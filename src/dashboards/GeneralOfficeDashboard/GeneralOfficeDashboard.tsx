import { useEffect, useRef, useState } from "react";
import CampuServeLogo from "../../components/CampuServeLogo";
import { useNotifications } from "../../hooks/useNotifications";
import {
    markNotificationRead,
    notifyOnce,
    roleAudience,
    studentAudience,
} from "../../services/notifications";
import "./GeneralOfficeDashboard.css";
import { signOut } from "firebase/auth";
import { auth } from "../../../firebase";
import MyProfile from "./myprofile";

import {
    collection,
    getDocs,
    onSnapshot,
    doc,
    query,
    updateDoc,
    where,
    serverTimestamp,
    type DocumentData,
    type QueryDocumentSnapshot,
    runTransaction,
} from "firebase/firestore";

import { db } from "../../../firebase";
import { logActivity } from "../../services/activityLog";
import {
    AWAITING_PAYMENT_STATUSES,
    PAID_STATUSES,
    claimStock,
    normalizedStatus,
    quantitiesByInventory,
    readStockLevels,
    releaseStock,
    reserveStock,
    setTotalStock,
    shouldExpireReservation,
    stockFields,
    stockStatus,
} from "../../services/inventoryStock";
import { downloadXlsx, type XlsxCell } from "../../utils/xlsx";

/* const inventoryFilters = [
    "All",
    "Female RTW",
    "Female Fabric",
    "Female TOP",
    "Female SKIRT",
    "Male RTW",
    "Male Fabric",
    "Male TOP",
    "Male SLACKS",
    "PE SET",
    "PE SHIRT",
    "PE JOGGING"
]; */

// =========================
// INVENTORY TYPE
// =========================
//
// One shared stock pool (services/inventoryStock):
//   availableStock + reservedQuantity = totalStock
// There is no Online / Walk-in split and no 70/30 allocation.

type InventoryItem = {
    id: string;
    itemName: string;
    size: string;
    price: number;

    totalStock: number;
    availableStock: number;
    reservedQuantity: number;

    status: string;
};


// =========================
// RESERVATION ITEM TYPE
// =========================

type ReservationItem = {
    inventoryId: string;
    itemName: string;
    price: number;
    quantity: number;
    size: string;
    subtotal: number;
};

const emptyRequestItem = (): ReservationItem => ({
    inventoryId: "",
    itemName: "",
    price: 0,
    quantity: 1,
    size: "",
    subtotal: 0,
});

// Statuses that share one list (older records use "Unpaid" / "approved").
const isAwaitingPayment = (status: string) =>
    AWAITING_PAYMENT_STATUSES.includes(normalizedStatus(status));

const isPaid = (status: string) =>
    PAID_STATUSES.includes(normalizedStatus(status));

/** Firestore Timestamp (or date-like value) -> milliseconds, 0 if missing. */
function toMillis(value: unknown): number {
    if (!value) return 0;
    const timestamp = value as { toMillis?: () => number };
    if (typeof timestamp.toMillis === "function") return timestamp.toMillis();
    const date = new Date(value as string | number);
    return Number.isNaN(date.getTime()) ? 0 : date.getTime();
}

/** yyyy-mm-dd in local time, for <input type="date">. */
function dateInputValue(date: Date): string {
    const pad = (value: number) => String(value).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Group inventory names for the dashboard stock summary. */
function inventoryGroup(itemName: string): string {
    const name = itemName.trim().toLowerCase();
    if (name.includes("id lace")) return "ID Lace";
    if (name.startsWith("pe ")) return "PE Uniform";
    if (name.includes("female") || name.includes("male")) return "School Uniform";
    return "Other Items";
}


// =========================
// RESERVATION TYPE
// =========================

type ItemReservation = {
    id: string;
    reservationId: string;
    claimStubId: string;
    fullName: string;
    studentId: string;
    mobileNumber: string;
    program: string;
    pickupDate: string;
    claimedAt: any;
    status: string;
    totalAmount: number;
    cancellationReason?: string;
    paymentCode?: string;
    payment_status?: "UNPAID" | "PAID";
    createdAt: any;
    items: ReservationItem[];
    payment_confirmed_at?: any;
};

type GeneralOfficeDashboardProps = {
    account: {
        name?: string;
        email?: string;
        employeeID?: string;
        campus?: string;
        department?: string;
        mobileNumber?: string;
        position?: string;
        role?: string;
        status?: string;
    };
};


/* Firestore document -> inventory row (shared by the live listener and
   the manual Refresh button). */
function toInventoryItem(
    document: QueryDocumentSnapshot<DocumentData>
): InventoryItem {

    const data = document.data();
    const levels = readStockLevels(data);

    return {
        id: document.id,
        itemName: data.itemName || "",
        size: data.size || "",
        price: Number(data.price) || 0,

        ...levels,

        // Always follows the shared available stock.
        status: stockStatus(levels.availableStock),
    };
}

/* Firestore document -> reservation row. */
function toReservation(
    document: QueryDocumentSnapshot<DocumentData>
): ItemReservation {

    const data = document.data();

    const items: ReservationItem[] =
        Array.isArray(data.items)
            ? data.items.map((item: any) => ({

                inventoryId:
                    item.inventoryId || "",

                itemName:
                    item.itemName || "",

                price:
                    Number(item.price) || 0,

                quantity:
                    Number(item.quantity) || 0,

                size:
                    item.size || "",

                subtotal:
                    Number(item.subtotal) || 0,
            }))
            : [];

    return {
        id: document.id,

        reservationId:
            data.reservationId || document.id,

        claimStubId:
            data.claimStubId || "",

        paymentCode:
            data.paymentCode || "",

        payment_status:
            data.payment_status || "UNPAID",

        fullName:
            data.fullName || "",

        studentId:
            data.studentId || "",

        mobileNumber:
            data.mobileNumber || "",

        program:
            data.program || "",

        pickupDate:
            data.pickupDate || "",

        claimedAt:
            data.claimedAt || "",


        status:
            data.status || "Pending",

        totalAmount:
            Number(data.totalAmount) || 0,

        createdAt:
            data.createdAt || null,

        cancellationReason:
            data.cancellationReason || "",

        payment_confirmed_at:
            data.payment_confirmed_at || null,

        items: items,
    };
}

/*
 * When the sale happened: claimedAt, or for older claimed records that
 * never saved it, the payment time, then the reservation time.
 */
function saleMillis(reservation: ItemReservation): number {
    return (
        toMillis(reservation.claimedAt) ||
        toMillis(reservation.payment_confirmed_at) ||
        toMillis(reservation.createdAt)
    );
}

const reservationQuantity = (reservation: ItemReservation) =>
    reservation.items.reduce(
        (total, item) => total + Number(item.quantity || 0),
        0
    );

/* Newest reservation first. */
function sortNewestFirst(list: ItemReservation[]): ItemReservation[] {
    const millis = (value: any) => (value?.toMillis ? value.toMillis() : 0);
    return [...list].sort((a, b) => millis(b.createdAt) - millis(a.createdAt));
}

function GeneralOfficeDashboard({ account }: GeneralOfficeDashboardProps) {

    const [activePage, setActivePage] = useState("Dashboard");
    const [menuOpen, setMenuOpen] = useState(true);
    const [showNotifications, setShowNotifications] = useState(false);

    const notificationUserKey = account.email || "general-office";

    // Who is recorded in the activity log for actions on this page.
    const logActor = {
        id: account.email,
        name: account.name || account.email || "General Office",
        role: "general_office",
    };

    const {
        items: notifications,
        unread: unreadNotifications,
        loading: notificationsLoading,
    } = useNotifications(
        roleAudience("general_office"),
        notificationUserKey
    );

    const [requestSearch, setRequestSearch] = useState("");
    const [reservationSearch, setReservationSearch] = useState("");
    const [claimingSearch, setClaimingSearch] = useState("");

    // Sales report period: the inputs, and the range applied to the report.
    // Empty means no limit on that side.
    const [reportFromInput, setReportFromInput] = useState("");
    const [reportToInput, setReportToInput] = useState("");
    const [reportRange, setReportRange] = useState({ from: "", to: "" });

    // =========================
    // INVENTORY STATE
    // =========================
    const handleLogout = async () => {

        try {
            await signOut(auth);
            // Make sure the application returns to the login screen
            // even if the parent authentication state does not refresh immediately.
            window.location.reload();
        } catch (logoutError) {
            setError(
                `Could not log out: ${logoutError instanceof Error
                    ? logoutError.message
                    : "Unknown error"
                }`,
            );
        }
    };
    const [inventory, setInventory] =
        useState<InventoryItem[]>([]);
    const [inventoryFilter, setInventoryFilter] = useState<string>("All");

    const inventoryFilters = [
        "All",
        ...Array.from(
            new Set(
                inventory.map((item) => item.itemName.trim())
            )
        ).sort((a, b) => a.localeCompare(b)),
    ];
    const filteredInventory = inventory.filter((item) => {
        if (inventoryFilter === "All") {
            return true;
        }

        return item.itemName.trim() === inventoryFilter;
    });

    const [loadingInventory, setLoadingInventory] =
        useState(false);

    // =========================
    // RESERVATION STATE
    // =========================

    const [reservations, setReservations] =
        useState<ItemReservation[]>([]);

    const [loadingReservations, setLoadingReservations] =
        useState(false);
    // =========================
    // LIVE RESERVATION NOTIFICATIONS
    // =========================

    type LiveReservationNotification = {
        id: string;
        title: string;
        message: string;
        createdAt: number;
        destination: string;
    };

    const [liveReservationNotifications, setLiveReservationNotifications] =
        useState<LiveReservationNotification[]>([]);

    const [liveUnreadCount, setLiveUnreadCount] = useState(0);

    const previousReservationsRef = useRef<Map<string, any>>(new Map());

    const hasInitialReservationSnapshot = useRef(false);
    // =========================
    // ADD REQUEST MODAL STATE
    // =========================

    const [showAddRequestModal, setShowAddRequestModal] =
        useState(false);

    const [newRequest, setNewRequest] = useState({
        reservationId: "",
        claimStubId: "",
        fullName: "",
        studentId: "",
        mobileNumber: "",
        program: "",
        pickupDate: "",
        totalAmount: 0,
        items: [] as ReservationItem[],
    });

    const [newRequestItem, setNewRequestItem] =
        useState<ReservationItem>(emptyRequestItem);

    const [transactionFilter, setTransactionFilter] = useState("All");
    const [transactionSearch, setTransactionSearch] = useState("");

    // =========================
    // EDIT STOCK MODAL
    // =========================

    const [showEditStockModal, setShowEditStockModal] =
        useState(false);
    const [, setError] = useState("");


    const [selectedInventoryItem, setSelectedInventoryItem] =
        useState<InventoryItem | null>(null);

    // Only price and total stock are edited here. Reserved stock belongs to
    // the reservations holding it; available stock follows from both.
    const [editStock, setEditStock] = useState({
        price: 0,
        totalStock: 0,
    });

    // The item as it is now (live), so Reserved/Available stay current
    // while the modal is open.
    const liveEditItem = selectedInventoryItem
        ? inventory.find((item) => item.id === selectedInventoryItem.id) ||
          selectedInventoryItem
        : null;

    const openEditStockModal = (item: InventoryItem) => {
        setSelectedInventoryItem(item);

        setEditStock({
            price: Number(item.price || 0),
            totalStock: Number(item.totalStock || 0),
        });
        setShowEditStockModal(true);
    };

    // =========================
    // SAVE EDITED STOCK
    // =========================
    //
    // New total stock; units held by active reservations stay held:
    //   availableStock = totalStock - reservedQuantity
    // Read and written in one transaction, so a reservation made while the
    // modal was open is not lost.

    const saveEditedStock = async () => {

        if (!selectedInventoryItem) {
            return;
        }

        const price = Number(editStock.price);
        const newTotal = Number(editStock.totalStock);

        if (!Number.isFinite(price) || price < 0) {
            alert("Price cannot be negative.");
            return;
        }

        if (!Number.isInteger(newTotal) || newTotal < 0) {
            alert("Total stock must be a whole number of zero or more.");
            return;
        }

        try {

            const saved = await runTransaction(db, async (transaction) => {
                const inventoryRef = doc(
                    db,
                    "inventory",
                    selectedInventoryItem.id
                );

                const snapshot = await transaction.get(inventoryRef);

                if (!snapshot.exists()) {
                    throw new Error("This inventory item no longer exists.");
                }

                // Throws if the new total is below what is reserved.
                const levels = setTotalStock(
                    readStockLevels(snapshot.data()),
                    newTotal
                );

                transaction.update(inventoryRef, {
                    price,
                    ...stockFields(levels),
                });

                return levels;
            });

            void logActivity(
                logActor,
                "INVENTORY_UPDATED",
                `Updated stock for ${selectedInventoryItem.itemName} (${selectedInventoryItem.size}).`,
                {
                    price,
                    totalStock: saved.totalStock,
                    availableStock: saved.availableStock,
                    reservedQuantity: saved.reservedQuantity,
                }
            );

            setShowEditStockModal(false);
            setSelectedInventoryItem(null);


        } catch (error) {

            console.error("Error updating stock:", error);
            alert(
                error instanceof Error
                    ? error.message
                    : "Failed to update stock."
            );
        }
    };

    // =========================
    // LOAD INVENTORY
    // =========================

    /*
     * Inventory stays live: changes (approvals, claims, stock edits)
     * arrive on their own, so actions don't reload the whole list.
     */
    useEffect(() => {
        setLoadingInventory(true);

        const unsubscribe = onSnapshot(
            collection(db, "inventory"),
            (snapshot) => {
                setInventory(snapshot.docs.map(toInventoryItem));
                setLoadingInventory(false);
            },
            (error) => {
                console.error("Error loading inventory:", error);
                setLoadingInventory(false);
            }
        );

        return () => unsubscribe();
    }, []);

    /* Manual refresh (Refresh button); normally the live listener is enough. */

    const loadInventory = async () => {

        setLoadingInventory(true);

        try {

            const inventorySnapshot = await getDocs(
                collection(db, "inventory")
            );

            const inventoryData: InventoryItem[] =
                inventorySnapshot.docs.map(toInventoryItem);

            setInventory(inventoryData);

        } catch (error) {

            console.error("Error loading inventory:", error);

        } finally {

            setLoadingInventory(false);
        }
    };

    // =========================
    // LOAD RESERVATIONS
    // =========================

    /* Manual refresh (Refresh button); the live listener below keeps the
       list up to date on its own. */

    /*
     * Pending (unpaid) reservations older than 24 hours expire and their
     * stock goes back to the shared pool:
     *   availableStock += qty, reservedQuantity -= qty
     * Paid, Claimed, Cancelled and Expired reservations never expire.
     * stockReserved is checked and cleared in the same transaction, so the
     * stock comes back once even if this runs twice (or alongside the
     * daily expire-reservations job).
     */
    const expiringRef = useRef(false);

    const expireOldReservations = async () => {
        if (expiringRef.current) return;
        expiringRef.current = true;

        try {
            const snapshot = await getDocs(
                query(
                    collection(db, "itemReservations"),
                    where("status", "in", [
                        "Pending",
                        "PENDING",
                        "pending",
                        "Unpaid",
                        "UNPAID",
                        "unpaid",
                    ])
                )
            );

            for (const reservationDoc of snapshot.docs) {
                if (
                    !shouldExpireReservation(
                        reservationDoc.data(),
                        toMillis(reservationDoc.data().createdAt),
                        Date.now()
                    )
                ) {
                    continue;
                }

                try {
                    const didExpire = await runTransaction(db, async (transaction) => {
                        const currentReservation = await transaction.get(
                            reservationDoc.ref
                        );

                        if (!currentReservation.exists()) return false;

                        const currentData = currentReservation.data();

                        // Paid, expired or released since the list was read.
                        if (
                            !shouldExpireReservation(
                                currentData,
                                toMillis(currentData.createdAt),
                                Date.now()
                            )
                        ) {
                            return false;
                        }

                        const quantities = quantitiesByInventory(
                            currentData.items
                        );

                        // Read all inventory documents before writing.
                        const inventoryUpdates = [];

                        for (const [inventoryId, quantity] of quantities) {
                            const inventoryRef = doc(
                                db,
                                "inventory",
                                inventoryId
                            );

                            const inventorySnapshot = await transaction.get(
                                inventoryRef
                            );

                            // A deleted item has no stock to give back.
                            if (!inventorySnapshot.exists()) continue;

                            inventoryUpdates.push({
                                ref: inventoryRef,
                                levels: readStockLevels(
                                    inventorySnapshot.data()
                                ),
                                quantity,
                            });
                        }

                        // Restore the reserved stock to the shared pool.
                        for (const update of inventoryUpdates) {
                            transaction.update(
                                update.ref,
                                stockFields(
                                    releaseStock(update.levels, update.quantity)
                                )
                            );
                        }

                        transaction.update(reservationDoc.ref, {
                            status: "Expired",
                            stockReserved: false,
                            expiredAt: serverTimestamp(),
                            cancellationReason:
                                "Not paid within 24 hours.",
                        });

                        return true;
                    });

                    const data = reservationDoc.data();
                    const studentId = String(data.studentId || "");

                    // Same notification the daily job sends (written once).
                    if (didExpire && studentId) {
                        const reservationId = String(
                            data.reservationId || reservationDoc.id
                        );

                        void notifyOnce(`expired-${reservationDoc.id}`, {
                            audience: studentAudience(studentId),
                            type: "CANCELLED",
                            title: "Reservation Expired",
                            message: `Your reservation ${reservationId} expired because it wasn't paid within 24 hours. The items went back to stock.`,
                            kind: "ITEM",
                            relatedId: reservationId,
                        });
                    }
                } catch (error) {
                    // One bad record must not stop the others.
                    console.error(
                        `Could not expire reservation ${reservationDoc.id}:`,
                        error
                    );
                }
            }

        } catch (error) {
            console.error("Error expiring old reservations:", error);
        } finally {
            expiringRef.current = false;
        }
    };

    // Check for unpaid reservations past 24 hours while the dashboard is
    // open: on load, then every 5 minutes.
    useEffect(() => {
        void expireOldReservations();

        const timer = window.setInterval(
            () => void expireOldReservations(),
            5 * 60 * 1000
        );

        return () => window.clearInterval(timer);
    }, []);


    const loadReservations = async () => {

        setLoadingReservations(true);

        try {
            await expireOldReservations();


            const reservationSnapshot = await getDocs(
                collection(db, "itemReservations")
            );

            const reservationData: ItemReservation[] =
                reservationSnapshot.docs.map(toReservation);

            setReservations(sortNewestFirst(reservationData));

        } catch (error) {

            console.error("Error loading reservations:", error);

        } finally {

            setLoadingReservations(false);
        }
    };
    // =========================
    // REAL-TIME RESERVATION LISTENER
    // =========================

    useEffect(() => {
        setLoadingReservations(true);

        const unsubscribe = onSnapshot(
            collection(db, "itemReservations"),
            (snapshot) => {
                /*
                 * One live listener feeds both the reservation lists and
                 * the notifications. After the first load only changes
                 * are sent, so actions no longer reload every reservation.
                 */
                setReservations(sortNewestFirst(snapshot.docs.map(toReservation)));
                setLoadingReservations(false);

                // First snapshot: remember existing reservations.
                // Do not notify the user about old records.
                if (!hasInitialReservationSnapshot.current) {
                    const initialReservations = new Map<string, any>();

                    snapshot.docs.forEach((document) => {
                        initialReservations.set(
                            document.id,
                            document.data()
                        );
                    });

                    previousReservationsRef.current = initialReservations;
                    hasInitialReservationSnapshot.current = true;

                    return;
                }

                const newNotifications: LiveReservationNotification[] = [];

                snapshot.docChanges().forEach((change) => {
                    const reservationId = change.doc.id;
                    const newData = change.doc.data();
                    const oldData =
                        previousReservationsRef.current.get(reservationId);

                    let title = "";
                    let message = "";
                    let destination = "Reservations";

                    if (change.type === "added") {
                        title = "New Item Reservation";
                        message = `${newData.fullName || "A student"} submitted a new item reservation.`;
                        destination = "Requests";
                    }

                    if (change.type === "modified" && oldData) {
                        if (newData.status !== oldData.status) {
                            const status = String(newData.status || "");

                            title = status.toLowerCase().includes("cancel")
                                ? "Reservation Cancelled"
                                : "Reservation Status Updated";

                            message = `${newData.fullName || "A student"}'s reservation status is now ${status}.`;
                        } else if (
                            newData.pickupDate !== oldData.pickupDate

                        ) {
                            title = "Pickup Schedule Updated";
                            message = `${newData.fullName || "A student"}'s pickup schedule has changed.`;
                        } else if (
                            newData.payment_status !== oldData.payment_status
                        ) {
                            title = "Payment Status Updated";
                            message = `${newData.fullName || "A student"}'s payment status is now ${newData.payment_status || "updated"}.`;
                        } else if (
                            newData.cancellationReason !== oldData.cancellationReason
                        ) {
                            title = "Cancellation Details Updated";
                            message = `${newData.fullName || "A student"} updated their cancellation details.`;
                        }
                    }

                    if (change.type === "removed") {
                        title = "Reservation Removed";
                        message = `${oldData?.fullName || "A student's"} reservation was removed.`;
                    }

                    if (title && message) {
                        newNotifications.push({
                            id: `${reservationId}-${Date.now()}-${newNotifications.length}`,
                            title,
                            message,
                            createdAt: Date.now(),
                            destination,
                        });
                    }

                    // Remember the latest data for the next comparison.
                    if (change.type === "removed") {
                        previousReservationsRef.current.delete(reservationId);
                    } else {
                        previousReservationsRef.current.set(
                            reservationId,
                            newData
                        );
                    }
                });

                if (newNotifications.length > 0) {
                    setLiveReservationNotifications((previous) =>
                        [...newNotifications, ...previous].slice(0, 20)
                    );

                    setLiveUnreadCount((previous) =>
                        previous + newNotifications.length
                    );
                }
            },
            (error) => {
                console.error(
                    "Real-time reservation listener error:",
                    error
                );
                setLoadingReservations(false);
            }
        );

        return () => unsubscribe();
    }, []);

    // =========================
    // UPDATE PICKUP DATE
    // =========================

    const updatePickupDate = async (
        reservationId: string,
        newPickupDate: string
    ) => {

        try {

            await updateDoc(
                doc(db, "itemReservations", reservationId),
                {
                    pickupDate: newPickupDate,
                }
            );

            void logActivity(
                logActor,
                "RESERVATION_PICKUP_UPDATED",
                `Changed the pickup date of reservation ${reservationId}.`,
                { pickupDate: newPickupDate }
            );


        } catch (error) {

            console.error("Error updating pickup date:", error);
        }
    };

    // =========================
    // CANCEL RESERVATION
    // =========================



    const cancelReservation = async () => {
        if (!selectedReservationForCancel) {
            return;
        }

        if (!cancellationReason.trim()) {
            alert("Please enter a cancellation reason.");
            return;
        }

        try {
            let stockWasReserved = false;

            await runTransaction(db, async (transaction) => {
                const reservationRef = doc(
                    db,
                    "itemReservations",
                    selectedReservationForCancel.id
                );

                const reservationSnapshot = await transaction.get(
                    reservationRef
                );

                if (!reservationSnapshot.exists()) {
                    throw new Error("Reservation not found.");
                }

                const reservationData = reservationSnapshot.data();
                const currentStatus = normalizedStatus(reservationData.status);

                if (currentStatus === "cancelled") {
                    throw new Error("This reservation is already cancelled.");
                }

                if (["claimed", "completed", "expired"].includes(currentStatus)) {
                    throw new Error(
                        `This reservation is already ${currentStatus} and can't be cancelled.`
                    );
                }

                // Held stock goes back once: stockReserved is cleared below.
                stockWasReserved = reservationData.stockReserved === true;

                if (stockWasReserved) {
                    const quantities = quantitiesByInventory(
                        reservationData.items
                    );

                    // Read inventory documents before writing.
                    const inventoryUpdates = [];

                    for (const [inventoryId, quantity] of quantities) {
                        const inventoryRef = doc(db, "inventory", inventoryId);
                        const snapshot = await transaction.get(inventoryRef);

                        // A deleted item has no stock to give back.
                        if (!snapshot.exists()) continue;

                        inventoryUpdates.push({
                            ref: inventoryRef,
                            levels: readStockLevels(snapshot.data()),
                            quantity,
                        });
                    }

                    // availableStock += qty, reservedQuantity -= qty
                    for (const update of inventoryUpdates) {
                        transaction.update(
                            update.ref,
                            stockFields(
                                releaseStock(update.levels, update.quantity)
                            )
                        );
                    }
                }

                transaction.update(reservationRef, {
                    status: "Cancelled",
                    cancellationReason: cancellationReason.trim(),
                    cancelledAt: serverTimestamp(),
                    stockReserved: false,
                });
            });

            void logActivity(
                logActor,
                "RESERVATION_CANCELLED",
                `Cancelled reservation ${selectedReservationForCancel.id}.`,
                {
                    reason: cancellationReason.trim(),
                    stockRestored: stockWasReserved,
                }
            );

            alert(
                stockWasReserved
                    ? "Reservation cancelled successfully. Reserved stock has been released."
                    : "Reservation cancelled successfully."
            );

            setShowCancelModal(false);
            setSelectedReservationForCancel(null);
            setCancellationReason("");


        } catch (error) {
            console.error("Error cancelling reservation:", error);

            alert(
                error instanceof Error
                    ? error.message
                    : "Failed to cancel reservation."
            );
        }
    };


    // =========================
    // ADD REQUEST ITEM
    // =========================

    const addRequestItem = () => {

        if (
            !newRequestItem.inventoryId ||
            !newRequestItem.itemName ||
            !newRequestItem.size ||
            newRequestItem.quantity <= 0
        ) {
            alert("Please complete the item details.");
            return;
        }

        // =========================
        // CHECK AVAILABLE STOCK
        // (counting what is already on this request)
        // =========================

        const inventoryItem = inventory.find(
            (item) => item.id === newRequestItem.inventoryId
        );

        if (inventoryItem) {
            const alreadyAdded = newRequest.items
                .filter((item) => item.inventoryId === inventoryItem.id)
                .reduce((total, item) => total + Number(item.quantity || 0), 0);

            const available = inventoryItem.availableStock;

            if (alreadyAdded + newRequestItem.quantity > available) {
                alert(
                    `Not enough stock for ${inventoryItem.itemName} (${inventoryItem.size}).\n\n` +
                    `Available: ${available}` +
                    (alreadyAdded > 0 ? ` (${alreadyAdded} already on this request)` : "")
                );
                return;
            }
        }

        const subtotal =
            Number(newRequestItem.price || 0) *
            Number(newRequestItem.quantity || 0);

        const itemToAdd: ReservationItem = {
            ...newRequestItem,
            price: Number(newRequestItem.price || 0),
            quantity: Number(newRequestItem.quantity || 0),
            subtotal: subtotal,
        };

        setNewRequest((previous) => ({
            ...previous,
            items: [...previous.items, itemToAdd],
            totalAmount: previous.totalAmount + subtotal,
        }));

        setNewRequestItem(emptyRequestItem());
    };

    // =========================
    // REMOVE REQUEST ITEM
    // =========================

    const removeRequestItem = (index: number) => {

        setNewRequest((previous) => {

            const itemToRemove =
                previous.items[index];

            const updatedItems =
                previous.items.filter(
                    (_, itemIndex) =>
                        itemIndex !== index
                );

            return {
                ...previous,
                items: updatedItems,
                totalAmount:
                    previous.totalAmount -
                    Number(itemToRemove?.subtotal || 0),
            };
        });
    };

    // =========================
    // COMPLETE RESERVATION
    // =========================
    //
    // Paid → Complete → Claimed. No approval step.
    // The held units leave inventory as a sale:
    //   totalStock -= qty, reservedQuantity -= qty
    // (availableStock is unchanged: those units were already taken out
    // of it when the student reserved.)
    // stockReserved is checked and cleared in the same transaction, so
    // stock is never deducted twice.
    //

    const completeReservation = async (reservationId: string) => {
        const reservation = reservations.find(
            (item) => item.id === reservationId
        );

        if (
            !window.confirm(
                `Hand over the items for ${reservation?.reservationId || reservationId}` +
                `${reservation?.fullName ? ` (${reservation.fullName})` : ""} ` +
                "and mark the reservation as Claimed?"
            )
        ) {
            return;
        }

        try {
            await runTransaction(db, async (transaction) => {
                const reservationRef = doc(
                    db,
                    "itemReservations",
                    reservationId
                );

                const reservationSnapshot = await transaction.get(
                    reservationRef
                );

                if (!reservationSnapshot.exists()) {
                    throw new Error("Reservation not found.");
                }

                const reservationData = reservationSnapshot.data();

                if (normalizedStatus(reservationData.status) === "claimed") {
                    throw new Error("This reservation is already claimed.");
                }

                if (!isPaid(reservationData.status)) {
                    throw new Error(
                        "Only paid reservations can be completed. The Cashier confirms the payment first."
                    );
                }

                if (reservationData.stockReserved !== true) {
                    throw new Error(
                        "This reservation does not hold any stock, so it can't be completed. Check the inventory records."
                    );
                }

                const quantities = quantitiesByInventory(
                    reservationData.items
                );

                if (quantities.size === 0) {
                    throw new Error("This reservation has no items.");
                }

                // Read all inventory documents first
                const inventoryUpdates = [];

                for (const [inventoryId, quantity] of quantities) {
                    const inventoryRef = doc(db, "inventory", inventoryId);
                    const snapshot = await transaction.get(inventoryRef);

                    if (!snapshot.exists()) {
                        throw new Error(
                            `Inventory item not found: ${inventoryId}`
                        );
                    }

                    const data = snapshot.data();

                    inventoryUpdates.push({
                        ref: inventoryRef,
                        // Throws if the stock records can't cover this claim.
                        levels: claimStock(
                            readStockLevels(data),
                            quantity,
                            `${data.itemName || inventoryId} (${data.size || "—"})`
                        ),
                    });
                }

                // Units leave inventory as completed sales.
                for (const update of inventoryUpdates) {
                    transaction.update(update.ref, stockFields(update.levels));
                }

                transaction.update(reservationRef, {
                    status: "Claimed",
                    claimedAt: serverTimestamp(),
                    stockReserved: false,
                });
            });

            void logActivity(
                logActor,
                "RESERVATION_CLAIMED",
                `Completed reservation ${reservationId}; marked as claimed.`
            );


            alert(
                "Reservation completed and marked as Claimed. Inventory has been updated."
            );

        } catch (error) {
            console.error("Error completing reservation:", error);

            alert(
                error instanceof Error
                    ? error.message
                    : "Failed to update reservation."
            );
        }
    };



    // =========================
    // CREATE NEW REQUEST
    // =========================


    const addingRequestRef = useRef(false);

    const addNewRequest = async () => {
        // A double click must not reserve the stock twice.
        if (addingRequestRef.current) {
            return;
        }

        if (
            !newRequest.fullName.trim() ||
            !newRequest.studentId.trim() ||
            !newRequest.mobileNumber.trim() ||
            !newRequest.program.trim() ||
            !newRequest.pickupDate ||
            newRequest.items.length === 0
        ) {
            alert(
                "Please complete all required fields and add at least one item."
            );
            return;
        }

        addingRequestRef.current = true;

        try {
            const reservationId =
                newRequest.reservationId.trim() ||
                `IR-${Date.now()}`;

            // Prepare reservation items
            const reservationItems = newRequest.items.map((item) => ({
                inventoryId: item.inventoryId,
                itemName: item.itemName,
                price: Number(item.price || 0),
                quantity: Number(item.quantity || 0),
                size: item.size,
                subtotal: Number(item.subtotal || 0),
            }));

            // Validate item quantities
            for (const item of reservationItems) {
                if (!item.inventoryId || item.quantity <= 0) {
                    throw new Error("Invalid reservation item or quantity.");
                }
            }

            // Units per inventory item (one shared stock pool).
            const quantities = quantitiesByInventory(reservationItems);

            // Create reservation document reference
            const reservationRef = doc(
                collection(db, "itemReservations")
            );

            await runTransaction(db, async (transaction) => {
                // Read every inventory document first.
                const inventoryUpdates = [];

                for (const [inventoryId, quantity] of quantities) {
                    const inventoryRef = doc(db, "inventory", inventoryId);
                    const snapshot = await transaction.get(inventoryRef);

                    if (!snapshot.exists()) {
                        throw new Error(
                            `Inventory item not found: ${inventoryId}`
                        );
                    }

                    const data = snapshot.data();

                    inventoryUpdates.push({
                        ref: inventoryRef,
                        // Throws (and nothing is reserved) if any item is short.
                        levels: reserveStock(
                            readStockLevels(data),
                            quantity,
                            `${data.itemName || inventoryId} (${data.size || "—"})`
                        ),
                    });
                }

                // availableStock -= qty, reservedQuantity += qty
                for (const update of inventoryUpdates) {
                    transaction.update(update.ref, stockFields(update.levels));
                }

                // Create reservation: Pending until the Cashier confirms payment.
                transaction.set(reservationRef, {
                    reservationId,

                    claimStubId: newRequest.claimStubId.trim(),

                    fullName: newRequest.fullName.trim(),
                    studentId: newRequest.studentId.trim(),
                    mobileNumber: newRequest.mobileNumber.trim(),
                    program: newRequest.program.trim(),

                    pickupDate: newRequest.pickupDate,

                    status: "Pending",

                    totalAmount: Number(newRequest.totalAmount || 0),

                    items: reservationItems,

                    stockReserved: true,
                    reservedAt: serverTimestamp(),
                    createdAt: serverTimestamp(),
                });
            });

            // The office doesn't wait for the log; it never throws.
            void logActivity(
                logActor,
                "RESERVATION_CREATED",
                `Entered a new reservation ${reservationId}.`,
                {
                    totalAmount: Number(newRequest.totalAmount || 0),
                    itemCount: newRequest.items.length,
                }
            );

            alert(
                "New request added. Stock has been reserved; the reservation is Pending until it is paid at the Cashier (it expires after 24 hours unpaid)."
            );

            setShowAddRequestModal(false);

            setNewRequest({
                reservationId: "",
                claimStubId: "",
                fullName: "",
                studentId: "",
                mobileNumber: "",
                program: "",
                pickupDate: "",
                totalAmount: 0,
                items: [],
            });

            setNewRequestItem(emptyRequestItem());


        } catch (error) {
            console.error("Error adding new request:", error);

            alert(
                error instanceof Error
                    ? error.message
                    : "Failed to add request. Please try again."
            );
        } finally {
            addingRequestRef.current = false;
        }
    };


    // =========================
    // COUNT RESERVATIONS
    // =========================
    //
    // Pending (awaiting payment) → Paid (ready to complete) → Claimed.
    // Older records may say "Unpaid" (= Pending) or "approved" (= Paid).

    const pendingReservations =
        reservations.filter((reservation) =>
            isAwaitingPayment(reservation.status)
        );

    const paidReservations =
        reservations.filter((reservation) =>
            isPaid(reservation.status)
        );

    const claimedReservations =
        reservations.filter(
            (reservation) =>
                normalizedStatus(reservation.status) === "claimed"
        );

    const [showCancelModal, setShowCancelModal] = useState(false);
    const [selectedReservationForCancel, setSelectedReservationForCancel] =
        useState<ItemReservation | null>(null);
    const [cancellationReason, setCancellationReason] = useState("");

    // =========================
    // REPORT PERIOD
    // =========================
    //
    // One Sales Report (every sale uses the shared stock). The From/To
    // dates are inclusive, local time; an empty side has no limit.

    const reportFromMs = reportRange.from
        ? new Date(`${reportRange.from}T00:00:00`).getTime()
        : -Infinity;

    const reportToMs = reportRange.to
        ? new Date(`${reportRange.to}T23:59:59.999`).getTime()
        : Infinity;

    const inReportRange = (millis: number) =>
        millis >= reportFromMs && millis <= reportToMs;

    const reportHasRange = Boolean(reportRange.from || reportRange.to);

    const formatReportDate = (value: string) =>
        new Date(`${value}T00:00:00`).toLocaleDateString(undefined, {
            year: "numeric",
            month: "short",
            day: "numeric",
        });

    const reportPeriodLabel = !reportHasRange
        ? "All dates"
        : reportRange.from && reportRange.to
            ? reportRange.from === reportRange.to
                ? formatReportDate(reportRange.from)
                : `${formatReportDate(reportRange.from)} – ${formatReportDate(reportRange.to)}`
            : reportRange.from
                ? `From ${formatReportDate(reportRange.from)}`
                : `Up to ${formatReportDate(reportRange.to)}`;

    const applyReportRange = (from: string, to: string) => {
        if (from && to && from > to) {
            alert("The From date must be on or before the To date.");
            return;
        }

        setReportFromInput(from);
        setReportToInput(to);
        setReportRange({ from, to });
    };

    const applyReportPreset = (preset: "today" | "week" | "month") => {
        const today = new Date();
        const start = new Date(today);
        const end = new Date(today);

        if (preset === "week") {
            // Monday to Sunday.
            const fromMonday = (today.getDay() + 6) % 7;
            start.setDate(today.getDate() - fromMonday);
            end.setDate(start.getDate() + 6);
        }

        if (preset === "month") {
            start.setDate(1);
            end.setMonth(today.getMonth() + 1, 0);
        }

        applyReportRange(dateInputValue(start), dateInputValue(end));
    };

    // =========================
    // SALES (claimed reservations in the period)
    // =========================
    //
    // Only Claimed reservations are sales. Pending, Paid, Expired and
    // Cancelled ones are never counted.

    const reportClaimed = claimedReservations
        .filter((reservation) => inReportRange(saleMillis(reservation)))
        .sort((a, b) => saleMillis(b) - saleMillis(a));

    const totalSales = reportClaimed.reduce(
        (total, reservation) => total + Number(reservation.totalAmount || 0),
        0
    );

    const totalItemsSold = reportClaimed.reduce(
        (total, reservation) => total + reservationQuantity(reservation),
        0
    );

    const averageTransaction =
        reportClaimed.length > 0 ? totalSales / reportClaimed.length : 0;

    // Reservations made in the period, by status.
    const reportReservations = reservations.filter((reservation) =>
        inReportRange(toMillis(reservation.createdAt))
    );

    const reportStatusCount = (matches: (status: string) => boolean) =>
        reportReservations.filter((reservation) => matches(reservation.status))
            .length;

    const reportStatusRows = [
        { label: "Pending (awaiting payment)", count: reportStatusCount(isAwaitingPayment) },
        { label: "Paid (ready to complete)", count: reportStatusCount(isPaid) },
        { label: "Claimed", count: reportStatusCount((status) => normalizedStatus(status) === "claimed") },
        { label: "Expired", count: reportStatusCount((status) => normalizedStatus(status) === "expired") },
        { label: "Cancelled", count: reportStatusCount((status) => normalizedStatus(status) === "cancelled") },
    ];

    // =========================
    // EXCEL EXPORT
    // =========================

    const exportSalesReport = () => {
        if (reportClaimed.length === 0) {
            alert("There are no completed sales in the selected period to export.");
            return;
        }

        const round = (value: number) => Math.round(value * 100) / 100;
        const money = (value: number) => ({ money: round(value) });
        const dateTime = (millis: number) =>
            millis ? new Date(millis).toLocaleString() : "";

        const headerRow = 9;

        const rows: XlsxCell[][] = [
            ["CampuServe Sales Report"],
            ["Period", reportPeriodLabel],
            ["Generated", new Date().toLocaleString()],
            [],
            ["Total Transactions", reportClaimed.length],
            ["Total Quantity Sold", totalItemsSold],
            ["Total Sales (PHP)", money(totalSales)],
            ["Average Transaction (PHP)", money(averageTransaction)],
            [],
            // rows[headerRow]
            [
                "Reservation ID",
                "Claim Stub ID",
                "Student ID",
                "Student Name",
                "Program",
                "Items",
                "Quantity",
                "Total Amount (PHP)",
                "Paid At",
                "Claimed At",
            ],
            ...reportClaimed.map((reservation): XlsxCell[] => [
                reservation.reservationId,
                reservation.claimStubId,
                reservation.studentId,
                reservation.fullName,
                reservation.program,
                reservation.items
                    .map(
                        (item) =>
                            `${item.itemName}${item.size ? ` (${item.size})` : ""} x${item.quantity}`
                    )
                    .join("; "),
                reservationQuantity(reservation),
                money(Number(reservation.totalAmount || 0)),
                dateTime(toMillis(reservation.payment_confirmed_at)),
                dateTime(saleMillis(reservation)),
            ]),
        ];

        downloadXlsx("CampuServe_Sales_Report.xlsx", "Sales Report", rows, {
            columnWidths: [26, 16, 14, 26, 30, 48, 10, 18, 22, 22],
            boldRows: [0, headerRow],
        });

        void logActivity(
            logActor,
            "REPORT_EXPORTED",
            `Exported the sales report (${reportPeriodLabel}).`,
            {
                transactions: reportClaimed.length,
                totalSales: round(totalSales),
            }
        );
    };

    // =========================
    // REPORT INVENTORY
    // =========================
    //
    // Shared stock: availableStock + reservedQuantity = totalStock.

    const getAvailable = (item: InventoryItem) => item.availableStock;

    const totalStock = inventory.reduce(
        (total, item) =>
            total + Number(item.totalStock || 0),
        0
    );

    const totalAvailableStock = inventory.reduce(
        (total, item) => total + getAvailable(item),
        0
    );

    const totalReservedStock = inventory.reduce(
        (total, item) =>
            total + Number(item.reservedQuantity || 0),
        0
    );

    const lowStockItems = inventory.filter(
        (item) => getAvailable(item) <= 5
    );

    // Dashboard stock summary, one row per item group.
    const inventoryGroups = Object.values(
        inventory.reduce<
            Record<string, { name: string; total: number; available: number; reserved: number }>
        >((groups, item) => {
            const name = inventoryGroup(item.itemName);
            const group = groups[name] || { name, total: 0, available: 0, reserved: 0 };

            group.total += item.totalStock;
            group.available += item.availableStock;
            group.reserved += item.reservedQuantity;
            groups[name] = group;

            return groups;
        }, {})
    ).sort((a, b) => a.name.localeCompare(b.name));


    // =========================
    // TOP ITEMS
    // =========================

    const itemSales: {
        [key: string]: {
            itemName: string;
            quantity: number;
            sales: number;
        };
    } = {};

    reportClaimed.forEach((reservation) => {

        reservation.items.forEach((item) => {

            if (!itemSales[item.itemName]) {
                itemSales[item.itemName] = {
                    itemName: item.itemName,
                    quantity: 0,
                    sales: 0,
                };
            }

            itemSales[item.itemName].quantity +=
                Number(item.quantity || 0);

            itemSales[item.itemName].sales +=
                Number(item.subtotal || 0);
        });
    });

    const topItems =
        Object.values(itemSales)
            .sort((a, b) => b.quantity - a.quantity)
            .slice(0, 5);

    const matchesReservationSearch = (
        reservation: ItemReservation,
        searchText: string
    ) => {

        const search = searchText.trim().toLowerCase();

        if (!search) {
            return true;
        }

        return (
            reservation.reservationId.toLowerCase().includes(search) ||
            reservation.claimStubId.toLowerCase().includes(search) ||
            reservation.fullName.toLowerCase().includes(search) ||
            reservation.studentId.toLowerCase().includes(search) ||
            reservation.mobileNumber.toLowerCase().includes(search) ||
            reservation.program.toLowerCase().includes(search) ||
            reservation.items.some((item) =>
                item.itemName.toLowerCase().includes(search)
            )
        );
    };

    const filteredPending = pendingReservations.filter((reservation) =>
        matchesReservationSearch(reservation, requestSearch)
    );

    const filteredPaid = paidReservations.filter((reservation) =>
        matchesReservationSearch(reservation, reservationSearch)
    );

    const filteredClaimed = claimedReservations.filter((reservation) =>
        matchesReservationSearch(reservation, claimingSearch)
    );

    const filteredTransactions = reservations.filter((reservation) => {

        const status = normalizedStatus(reservation.status);

        const matchesStatus =
            transactionFilter === "All" ||
            (transactionFilter === "Pending" && isAwaitingPayment(status)) ||
            (transactionFilter === "Paid" && isPaid(status)) ||
            status === transactionFilter.toLowerCase();

        const search = transactionSearch.trim().toLowerCase();

        const matchesSearch =
            !search ||
            reservation.reservationId.toLowerCase().includes(search) ||
            reservation.claimStubId.toLowerCase().includes(search) ||
            reservation.fullName.toLowerCase().includes(search) ||
            reservation.studentId.toLowerCase().includes(search);

        return matchesStatus && matchesSearch;
    });

    return (

        <div className={`general-office-dashboard ${menuOpen ? "sidebar-open" : "sidebar-collapsed"}`}>
            <aside
                className={`registrar-menu ${menuOpen ? "open" : "collapsed"}`}
            >

                <div className="menu-header">

                    <div className="menu-brand">

                        <CampuServeLogo className="brand-mark" />

                        <div>
                            <strong>
                                CAMPUSERVE
                            </strong>

                            <span>
                                General Office
                            </span>
                        </div>

                    </div>

                    <button
                        className="menu-close-button"
                        onClick={() => setMenuOpen(false)}
                        aria-label="Close navigation menu"
                        title="Close menu"
                    >
                        ×
                    </button>

                </div>

                <nav
                    className="registrar-nav"
                    id="registrar-navigation"
                >

                    <button
                        className={
                            activePage === "Dashboard"
                                ? "nav-item active"
                                : "nav-item"
                        }
                        onClick={() =>
                            setActivePage("Dashboard")
                        }
                    >
                        <span>📊</span>
                        <span>Dashboard</span>
                    </button>

                    <button
                        className={
                            activePage === "Inventory"
                                ? "nav-item active"
                                : "nav-item"
                        }
                        onClick={() =>
                            setActivePage("Inventory")
                        }
                    >
                        <span>📦</span>
                        <span>Inventory</span>
                    </button>

                    <button
                        className={
                            activePage === "Requests"
                                ? "nav-item active"
                                : "nav-item"
                        }
                        onClick={() =>
                            setActivePage("Requests")
                        }
                    >
                        <span>📋</span>
                        <span>Requests</span>
                    </button>

                    <button
                        className={
                            activePage === "Reservations"
                                ? "nav-item active"
                                : "nav-item"
                        }
                        onClick={() =>
                            setActivePage("Reservations")
                        }
                    >
                        <span>📝</span>
                        <span>Reservations</span>
                    </button>

                    <button
                        className={
                            activePage === "Claiming"
                                ? "nav-item active"
                                : "nav-item"
                        }
                        onClick={() =>
                            setActivePage("Claiming")
                        }
                    >
                        <span>📦</span>
                        <span>Claimed Items</span>
                    </button>

                    <button
                        className={
                            activePage === "Transactions"
                                ? "nav-item active"
                                : "nav-item"
                        }
                        onClick={() =>
                            setActivePage("Transactions")
                        }
                    >
                        <span>💳</span>
                        <span>Transactions</span>
                    </button>

                    <button
                        className={
                            activePage === "Reports"
                                ? "nav-item active"
                                : "nav-item"
                        }
                        onClick={() =>
                            setActivePage("Reports")
                        }
                    >
                        <span>📊</span>
                        <span>Reports</span>
                    </button>

                </nav>

                <div className="menu-bottom">

                    <button
                        type="button"
                        className="staff-profile"
                        onClick={() => setActivePage("Profile")}
                    >
                        <div className="staff-avatar">
                            {(
                                account.name?.charAt(0) ||
                                "G"
                            ).toUpperCase()}
                        </div>

                        <div className="staff-info">
                            <strong>
                                {account.name || "General Office"}
                            </strong>

                            <span>
                                General Office
                            </span>
                        </div>
                    </button>

                    <button
                        className="logout-button"
                        onClick={handleLogout}
                    >
                        Log Out
                    </button>

                </div>

            </aside>


            {/* ========================= */}
            {/* MAIN CONTENT */}
            {/* ========================= */}

            <main className="go-main">



                {/* ========================= */}
                {/* HEADER */}
                {/* ========================= */}

                <header className="go-header">

                    <div className="go-header-title">
                        <button
                            className="menu-button"
                            onClick={() => setMenuOpen((current) => !current)}
                            aria-label={menuOpen ? "Close menu" : "Open menu"}
                        >
                            ☰
                        </button>

                        <h1>
                            {activePage === "Dashboard"
                                ? "General Office Dashboard"
                                : activePage}
                        </h1>

                        <p>
                            {activePage === "Dashboard"
                                ? `Welcome, ${account.name || "General Office"}.`
                                : `Manage ${activePage.toLowerCase()}.`}
                        </p>
                    </div>

                    <div className="go-header-actions">


                        <button
                            className="go-header-button"
                            onClick={() => {
                                const willOpen = !showNotifications;

                                setShowNotifications(willOpen);

                                if (willOpen) {
                                    setLiveUnreadCount(0);
                                }
                            }}
                        >🔔
                            {(unreadNotifications + liveUnreadCount) > 0 && (
                                <span className="go-notification-badge">
                                    {(unreadNotifications + liveUnreadCount) > 99
                                        ? "99+"
                                        : unreadNotifications + liveUnreadCount}
                                </span>
                            )}
                        </button>


                    </div>

                </header>
                {showNotifications && (
                    <div className="go-notification-popup">
                        <div className="go-notification-popup-header">
                            <h3>Notifications</h3>

                            <button
                                onClick={() => setShowNotifications(false)}
                            >
                                ✕
                            </button>
                        </div>

                        <div className="go-notification-list">
                            {notificationsLoading ? (
                                <p className="go-notification-empty">
                                    Loading notifications...
                                </p>
                            ) : (
                                <>
                                    {liveReservationNotifications.map((notification) => (
                                        <div
                                            key={notification.id}
                                            className="go-notification-item unread"
                                            onClick={() => {
                                                setActivePage(notification.destination);
                                                setShowNotifications(false);
                                            }}
                                            role="button"
                                            tabIndex={0}
                                        >
                                            <div className="go-notification-item-content">
                                                <strong>{notification.title}</strong>
                                                <p>{notification.message}</p>
                                            </div>
                                            <span className="go-notification-unread-dot" />
                                        </div>
                                    ))}

                                    {notifications.map((notification) => {
                                        const isUnread = !notification.readBy.includes(
                                            notificationUserKey
                                        );

                                        return (
                                            <div
                                                key={notification.id}
                                                className={`go-notification-item ${isUnread ? "unread" : ""}`}
                                                onClick={async () => {
                                                    let destination = "Dashboard";

                                                    if (notification.type === "STOCK") {
                                                        destination = "Inventory";
                                                    } else if (notification.type === "SUBMITTED") {
                                                        destination = "Requests";
                                                    } else if (notification.kind === "ITEM") {
                                                        destination = "Reservations";
                                                    } else if (notification.kind === "DOCUMENT") {
                                                        destination = "Requests";
                                                    }

                                                    if (isUnread) {
                                                        await markNotificationRead(
                                                            notification.id,
                                                            notificationUserKey
                                                        );
                                                    }

                                                    setActivePage(destination);
                                                    setShowNotifications(false);
                                                }}
                                            >
                                                <div className="go-notification-item-content">
                                                    <strong>{notification.title}</strong>
                                                    <p>{notification.message}</p>
                                                </div>

                                                {isUnread && (
                                                    <span className="go-notification-unread-dot" />
                                                )}
                                            </div>
                                        );
                                    })}

                                    {liveReservationNotifications.length === 0 &&
                                        notifications.length === 0 && (
                                            <p className="go-notification-empty">
                                                No notifications yet.
                                            </p>
                                        )}
                                </>
                            )}
                        </div>
                    </div>
                )}

                {/* ========================= */}
                {/* DASHBOARD PAGE */}
                {/* ========================= */}

                {activePage === "Dashboard" && (

                    <section className="go-content">

                        <div className="go-summary">

                            <div
                                className="go-summary-card"
                                onClick={() => setActivePage("Requests")}
                                style={{ cursor: "pointer" }}
                            >

                                <div className="go-card-icon purple">
                                    📝
                                </div>

                                <div>
                                    <p>Pending Reservations</p>
                                    <h2>{pendingReservations.length}</h2>
                                    <span>Awaiting payment</span>
                                </div>

                            </div>

                            <div
                                className="go-summary-card"
                                onClick={() => setActivePage("Reservations")}
                                style={{ cursor: "pointer" }}
                            >

                                <div className="go-card-icon green">
                                    ✓
                                </div>

                                <div>
                                    <p>Paid Reservations</p>
                                    <h2>{paidReservations.length}</h2>
                                    <span>Ready to complete</span>
                                </div>

                            </div>

                            <div
                                className="go-summary-card"
                                onClick={() => setActivePage("Claiming")}
                                style={{ cursor: "pointer" }}
                            >

                                <div className="go-card-icon blue">
                                    📦
                                </div>

                                <div>
                                    <p>Claimed Items</p>
                                    <h2>{claimedReservations.length}</h2>
                                    <span>Completed reservations</span>
                                </div>

                            </div>

                        </div>

                        <div className="go-dashboard-grid">

                            <section className="go-panel reservations-panel">

                                <button
                                    className="go-action-card"
                                    onClick={() => setActivePage("Reservations")}
                                >

                                    <span className="go-action-icon">
                                        📝
                                    </span>

                                    <div>
                                        <h3>Reservations</h3>
                                        <p>Review reservations</p>
                                    </div>

                                    <span className="go-arrow">→</span>

                                </button>

                                {loadingReservations ? (

                                    <p className="inventory-message">
                                        Loading reservations...
                                    </p>

                                ) : reservations.length === 0 ? (

                                    <p className="inventory-message">
                                        No reservations found.
                                    </p>

                                ) : (

                                    reservations
                                        .slice(0, 4)
                                        .map((reservation) => (

                                            <div
                                                className="go-reservation"
                                                key={reservation.id}
                                            >

                                                <div className="go-user-icon">
                                                    👤
                                                </div>

                                                <div className="go-reservation-info">

                                                    <h3>
                                                        {reservation.fullName}
                                                    </h3>

                                                    <p>
                                                        {reservation.items
                                                            .map(
                                                                (item) =>
                                                                    item.itemName
                                                            )
                                                            .join(", ")}
                                                    </p>

                                                </div>

                                                <span
                                                    className={`status ${reservation.status.toLowerCase()}`}
                                                >
                                                    {reservation.status}
                                                </span>

                                            </div>

                                        ))
                                )}

                            </section>

                            <section className="go-panel inventory-panel">

                                <button
                                    className="go-action-card"
                                    onClick={() => setActivePage("Inventory")}
                                >

                                    <span className="go-action-icon">
                                        📦
                                    </span>

                                    <div>
                                        <h3>Inventory</h3>
                                        <p>Manage item stock</p>
                                    </div>

                                    <span className="go-arrow">→</span>

                                </button>

                                {inventoryGroups.length === 0 ? (

                                    <p className="inventory-message">
                                        {loadingInventory
                                            ? "Loading inventory..."
                                            : "No inventory items found."}
                                    </p>

                                ) : (

                                    inventoryGroups.map((group) => {
                                        const percent = group.total > 0
                                            ? Math.round((group.available / group.total) * 100)
                                            : 0;

                                        return (

                                            <div className="inventory-item" key={group.name}>

                                                <div className="inventory-info">
                                                    <h3>{group.name}</h3>
                                                    <p>
                                                        {group.available.toLocaleString()} available of{" "}
                                                        {group.total.toLocaleString()} total
                                                        {group.reserved > 0
                                                            ? ` · ${group.reserved.toLocaleString()} reserved`
                                                            : ""}
                                                    </p>
                                                </div>

                                                <div className="stock-bar">
                                                    <div
                                                        className="stock-progress"
                                                        style={{ width: `${percent}%` }}
                                                    ></div>
                                                </div>

                                                <span>{percent}%</span>

                                            </div>

                                        );
                                    })

                                )}

                            </section>

                        </div>

                    </section>

                )}

                {/* ========================= */}
                {/* INVENTORY PAGE */}
                {/* ========================= */}

                {activePage === "Inventory" && (

                    <section className="go-content">

                        <section className="go-panel inventory-page">

                            <div className="inventory-page-header">

                                <div>
                                    <h2>Inventory</h2>
                                    <p>View and manage available items.</p>
                                </div>

                                <button
                                    className="inventory-refresh-button"
                                    onClick={loadInventory}
                                >
                                    ↻ Refresh
                                </button>

                            </div>
                            <div className="inventory-filter-buttons">
                                {inventoryFilters.map((filter) => (
                                    <button
                                        key={filter}
                                        type="button"
                                        className={
                                            inventoryFilter === filter
                                                ? "inventory-filter-btn active"
                                                : "inventory-filter-btn"
                                        }
                                        onClick={() => setInventoryFilter(filter)}
                                    >
                                        {filter}
                                    </button>
                                ))}
                            </div>

                            {loadingInventory ? (

                                <p className="inventory-message">
                                    Loading inventory...
                                </p>

                            ) : inventory.length === 0 ? (

                                <p className="inventory-message">
                                    No inventory items found.
                                </p>

                            ) : (

                                <div className="inventory-table-container">

                                    <table className="inventory-table">

                                        <thead>
                                            <tr>
                                                <th>Item</th>
                                                <th>Size</th>
                                                <th>Price</th>
                                                <th>Total Stock</th>
                                                <th>Reserved</th>
                                                <th>Available</th>
                                                <th>Status</th>
                                                <th>Action</th>
                                            </tr>
                                        </thead>
                                        <tbody>

                                            {filteredInventory.map((item) => (
                                                <tr key={item.id}>
                                                    <td>
                                                        <strong>{item.itemName}</strong>
                                                    </td>
                                                    <td>{item.size}</td>
                                                    <td>₱{item.price.toLocaleString()}</td>
                                                    <td>{item.totalStock}</td>
                                                    <td>{item.reservedQuantity}</td>
                                                    <td><strong>{item.availableStock}</strong></td>
                                                    <td>
                                                        <span
                                                            className={`inventory-status ${item.status
                                                                .toLowerCase()
                                                                .replace(/\s+/g, "-")}`}
                                                        >
                                                            {item.status}
                                                        </span>
                                                    </td>
                                                    <td>
                                                        <button
                                                            className="inventory-action-button"
                                                            onClick={() => openEditStockModal(item)}
                                                        >
                                                            Edit Stock
                                                        </button>
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>

                                    </table>

                                </div>

                            )}

                        </section>

                    </section>

                )}

                {/* ========================= */}
                {/* REQUESTS PAGE */}
                {/* ========================= */}

                {activePage === "Requests" && (

                    <section className="go-content">

                        <section className="go-panel inventory-page">

                            <div className="inventory-page-header">

                                <div>
                                    <h2>Requests</h2>
                                    <p>
                                        Pending reservations, awaiting payment at the
                                        Cashier. Stock is held for 24 hours; unpaid
                                        reservations then expire and the stock returns.
                                    </p>
                                </div>

                                <div
                                    style={{
                                        display: "flex",
                                        gap: "10px",
                                        alignItems: "center",
                                    }}
                                >

                                    <input
                                        type="text"
                                        placeholder="Search name, ID, item..."
                                        value={requestSearch}
                                        onChange={(e) => setRequestSearch(e.target.value)}
                                        style={{ padding: "8px" }}
                                    />

                                    <button
                                        className="inventory-refresh-button"
                                        onClick={() => setShowAddRequestModal(true)}
                                    >
                                        + Add Request
                                    </button>

                                    <button
                                        className="inventory-refresh-button"
                                        onClick={loadReservations}
                                    >
                                        ↻ Refresh
                                    </button>

                                </div>

                            </div>

                            {loadingReservations ? (

                                <p className="inventory-message">
                                    Loading requests...
                                </p>

                            ) : filteredPending.length === 0 ? (

                                <p className="inventory-message">
                                    No pending requests found.
                                </p>

                            ) : (

                                <div className="inventory-table-container">

                                    <table className="inventory-table">

                                        <thead>

                                            <tr>

                                                <th>Reservation ID</th>
                                                <th>Student</th>
                                                <th>Program</th>
                                                <th>Mobile</th>
                                                <th>Items</th>
                                                <th>Total</th>
                                                <th>Status</th>
                                                <th>Action</th>

                                            </tr>

                                        </thead>

                                        <tbody>

                                            {filteredPending.map((reservation) => (

                                                <tr key={reservation.id}>

                                                    <td>

                                                        <strong>
                                                            {reservation.reservationId}
                                                        </strong>

                                                    </td>

                                                    <td>

                                                        <strong>
                                                            {reservation.fullName}
                                                        </strong>

                                                        <br />

                                                        <small>
                                                            {reservation.studentId}
                                                        </small>

                                                    </td>

                                                    <td>
                                                        {reservation.program.toUpperCase()}
                                                    </td>

                                                    <td>
                                                        {reservation.mobileNumber}
                                                    </td>

                                                    <td>

                                                        {reservation.items.map(
                                                            (item, index) => (

                                                                <div
                                                                    key={index}
                                                                    style={{
                                                                        marginBottom:
                                                                            "6px",
                                                                    }}
                                                                >

                                                                    <strong>
                                                                        {item.itemName}
                                                                    </strong>

                                                                    <br />

                                                                    <small>

                                                                        Size:{" "}
                                                                        {item.size}

                                                                        {" | "}

                                                                        Qty:{" "}
                                                                        {item.quantity}

                                                                    </small>

                                                                </div>

                                                            )
                                                        )}

                                                    </td>

                                                    <td>

                                                        <strong>
                                                            ₱
                                                            {reservation.totalAmount.toLocaleString()}
                                                        </strong>

                                                    </td>


                                                    <td>

                                                        <span
                                                            className={`status ${reservation.status.toLowerCase()}`}
                                                        >
                                                            {reservation.status}
                                                        </span>

                                                    </td>

                                                    <td>

                                                        <div
                                                            style={{
                                                                display: "flex",
                                                                gap: "8px",
                                                            }}
                                                        >


                                                            <button
                                                                onClick={() => {
                                                                    setSelectedReservationForCancel(
                                                                        reservation
                                                                    );
                                                                    setCancellationReason("");
                                                                    setShowCancelModal(true);
                                                                }}
                                                            >
                                                                Cancel
                                                            </button>

                                                        </div>

                                                    </td>

                                                </tr>

                                            ))}

                                        </tbody>

                                    </table>

                                </div>

                            )}

                        </section>

                    </section>

                )}

                {/* ========================= */}
                {/* RESERVATIONS PAGE */}
                {/* ========================= */}

                {activePage === "Reservations" && (

                    <section className="go-content">

                        <section className="go-panel inventory-page">

                            <div className="inventory-page-header">

                                <div>
                                    <h2>Reservations</h2>
                                    <p>
                                        Paid reservations. Complete one when the
                                        student picks up the items: it becomes
                                        Claimed and the stock leaves inventory.
                                    </p>
                                </div>

                                <div
                                    style={{
                                        display: "flex",
                                        gap: "10px",
                                        alignItems: "center",
                                    }}
                                >

                                    <input
                                        type="text"
                                        placeholder="Search name, ID, stub, item..."
                                        value={reservationSearch}
                                        onChange={(e) => setReservationSearch(e.target.value)}
                                        style={{ padding: "8px" }}
                                    />

                                    <button
                                        className="inventory-refresh-button"
                                        onClick={loadReservations}
                                    >
                                        ↻ Refresh
                                    </button>

                                </div>

                            </div>

                            {loadingReservations ? (

                                <p className="inventory-message">
                                    Loading reservations...
                                </p>

                            ) : filteredPaid.length === 0 ? (

                                <p className="inventory-message">
                                    No paid reservations waiting to be completed.
                                </p>

                            ) : (

                                <div className="inventory-table-container">

                                    <table className="inventory-table">

                                        <thead>

                                            <tr>

                                                <th>Reservation ID</th>
                                                <th>Student</th>
                                                <th>Mobile</th>
                                                <th>Program</th>
                                                <th>Items</th>
                                                <th>Pickup</th>
                                                <th>Claim Stub ID</th>
                                                <th>Total</th>
                                                <th>Status</th>
                                                <th>Action</th>

                                            </tr>

                                        </thead>

                                        <tbody>

                                            {filteredPaid.map((reservation) => (

                                                <tr key={reservation.id}>

                                                    <td>

                                                        <strong>
                                                            {reservation.reservationId}
                                                        </strong>

                                                    </td>

                                                    <td>

                                                        <strong>
                                                            {reservation.fullName}
                                                        </strong>

                                                        <br />

                                                        <small>
                                                            ID:{" "}
                                                            {reservation.studentId}
                                                        </small>

                                                    </td>

                                                    <td>
                                                        {reservation.mobileNumber}
                                                    </td>

                                                    <td>
                                                        {reservation.program.toUpperCase()}
                                                    </td>

                                                    <td>

                                                        {reservation.items.map(
                                                            (item, index) => (

                                                                <div
                                                                    key={index}
                                                                    style={{
                                                                        marginBottom:
                                                                            "8px",
                                                                    }}
                                                                >

                                                                    <strong>
                                                                        {item.itemName}
                                                                    </strong>

                                                                    <br />

                                                                    <small>

                                                                        Size:{" "}
                                                                        {item.size}

                                                                        {" | "}

                                                                        Qty:{" "}
                                                                        {item.quantity}

                                                                        {" | "}

                                                                        ₱
                                                                        {item.subtotal.toLocaleString()}

                                                                    </small>

                                                                </div>

                                                            )
                                                        )}

                                                    </td>

                                                    <td>

                                                        <input
                                                            type="date"
                                                            value={
                                                                reservation.pickupDate
                                                            }
                                                            disabled={
                                                                !reservation.claimStubId.trim()
                                                            }
                                                            onChange={(e) =>
                                                                updatePickupDate(
                                                                    reservation.id,
                                                                    e.target.value
                                                                )
                                                            }
                                                            style={{
                                                                opacity:
                                                                    reservation.claimStubId.trim()
                                                                        ? 1
                                                                        : 0.5,
                                                                cursor:
                                                                    reservation.claimStubId.trim()
                                                                        ? "pointer"
                                                                        : "not-allowed",
                                                            }}
                                                        />

                                                    </td>

                                                    <td>

                                                        <strong>
                                                            {reservation.claimStubId}
                                                        </strong>

                                                    </td>

                                                    <td>

                                                        <strong>
                                                            ₱
                                                            {reservation.totalAmount.toLocaleString()}
                                                        </strong>

                                                    </td>


                                                    <td>

                                                        <span
                                                            className={`status ${reservation.status.toLowerCase()}`}
                                                        >
                                                            {reservation.status}
                                                        </span>

                                                    </td>

                                                    <td>

                                                        <div
                                                            style={{
                                                                display: "flex",
                                                                gap: "8px",
                                                            }}
                                                        >

                                                            {/* Paid → Complete → Claimed */}
                                                            <button
                                                                onClick={() =>
                                                                    completeReservation(
                                                                        reservation.id
                                                                    )
                                                                }
                                                            >
                                                                Complete
                                                            </button>

                                                            <button
                                                                onClick={() => {
                                                                    setSelectedReservationForCancel(
                                                                        reservation
                                                                    );
                                                                    setCancellationReason("");
                                                                    setShowCancelModal(true);
                                                                }}
                                                            >
                                                                Cancel
                                                            </button>

                                                        </div>

                                                    </td>

                                                </tr>

                                            ))}

                                        </tbody>

                                    </table>

                                </div>

                            )}

                        </section>

                    </section>

                )}

                {/* ========================= */}
                {/* CLAIMED ITEMS PAGE */}
                {/* ========================= */}

                {activePage === "Claiming" && (

                    <section className="go-content">

                        <section className="go-panel inventory-page">

                            <div className="inventory-page-header">

                                <div>
                                    <h2>Claimed Items</h2>
                                    <p>View completed item reservations.</p>
                                </div>

                                <div
                                    style={{
                                        display: "flex",
                                        gap: "10px",
                                        alignItems: "center",
                                    }}
                                >

                                    <input
                                        type="text"
                                        placeholder="Search name, ID, stub, item..."
                                        value={claimingSearch}
                                        onChange={(e) => setClaimingSearch(e.target.value)}
                                        style={{ padding: "8px" }}
                                    />

                                    <button
                                        className="inventory-refresh-button"
                                        onClick={loadReservations}
                                    >
                                        ↻ Refresh
                                    </button>

                                </div>

                            </div>

                            {loadingReservations ? (

                                <p className="inventory-message">
                                    Loading claimed items...
                                </p>

                            ) : filteredClaimed.length === 0 ? (

                                <p className="inventory-message">
                                    No claimed items found.
                                </p>

                            ) : (

                                <div className="inventory-table-container">

                                    <table className="inventory-table">

                                        <thead>

                                            <tr>

                                                <th>Reservation ID</th>
                                                <th>Claim Stub ID</th>
                                                <th>Student</th>
                                                <th>Program</th>
                                                <th>Items</th>
                                                <th>Pickup Date</th>
                                                <th>Claiming Date</th>
                                                <th>Total</th>
                                                <th>Status</th>

                                            </tr>

                                        </thead>

                                        <tbody>

                                            {filteredClaimed.map((reservation) => (

                                                <tr key={reservation.id}>

                                                    <td>

                                                        <strong>
                                                            {reservation.reservationId}
                                                        </strong>

                                                    </td>

                                                    <td>

                                                        <strong>
                                                            {reservation.claimStubId}
                                                        </strong>

                                                    </td>

                                                    <td>

                                                        <strong>
                                                            {reservation.fullName}
                                                        </strong>

                                                        <br />

                                                        <small>
                                                            ID:{" "}
                                                            {reservation.studentId}
                                                        </small>

                                                    </td>

                                                    <td>
                                                        {reservation.program.toUpperCase()}
                                                    </td>

                                                    <td>

                                                        {reservation.items.map(
                                                            (item, index) => (

                                                                <div
                                                                    key={index}
                                                                    style={{
                                                                        marginBottom:
                                                                            "8px",
                                                                    }}
                                                                >

                                                                    <strong>
                                                                        {item.itemName}
                                                                    </strong>

                                                                    <br />

                                                                    <small>

                                                                        Size:{" "}
                                                                        {item.size}

                                                                        {" | "}

                                                                        Qty:{" "}
                                                                        {item.quantity}

                                                                    </small>

                                                                </div>

                                                            )
                                                        )}

                                                    </td>

                                                    <td>

                                                        <strong>
                                                            {reservation.pickupDate}
                                                        </strong>

                                                    </td>

                                                    <td>

                                                        <strong>

                                                            {reservation.claimedAt
                                                                ? reservation.claimedAt
                                                                    .toDate()
                                                                    .toLocaleString()
                                                                : "Not yet claimed"}

                                                        </strong>

                                                    </td>

                                                    <td>

                                                        <strong>
                                                            ₱
                                                            {reservation.totalAmount.toLocaleString()}
                                                        </strong>

                                                    </td>


                                                    <td>

                                                        <span
                                                            className={`status ${reservation.status.toLowerCase()}`}
                                                        >
                                                            {reservation.status}
                                                        </span>

                                                    </td>

                                                </tr>

                                            ))}

                                        </tbody>

                                    </table>

                                </div>

                            )}

                        </section>

                    </section>

                )}

                {/* ========================= */}
                {/* REPORTS PAGE */}
                {/* ========================= */}

                {activePage === "Reports" && (

                    <section className="go-content">

                        <section className="go-panel">

                            <div className="inventory-page-header">

                                <div>
                                    <h2>Sales Report</h2>
                                    <p>
                                        Showing:{" "}
                                        <strong>{reportPeriodLabel}</strong>
                                        {" · "}completed (claimed) reservations only
                                    </p>
                                </div>

                                <button
                                    className="inventory-refresh-button"
                                    onClick={exportSalesReport}
                                    disabled={reportClaimed.length === 0}
                                    title={
                                        reportClaimed.length === 0
                                            ? "No completed sales in this period"
                                            : "Download CampuServe_Sales_Report.xlsx"
                                    }
                                >
                                    ⬇ Export to Excel
                                </button>

                            </div>

                            <div
                                style={{
                                    display: "flex",
                                    flexWrap: "wrap",
                                    gap: "10px",
                                    alignItems: "flex-end",
                                }}
                            >

                                <label
                                    style={{
                                        display: "flex",
                                        flexDirection: "column",
                                        gap: "4px",
                                    }}
                                >
                                    From
                                    <input
                                        type="date"
                                        value={reportFromInput}
                                        max={reportToInput || undefined}
                                        onChange={(e) =>
                                            setReportFromInput(e.target.value)
                                        }
                                        style={{ padding: "8px" }}
                                    />
                                </label>

                                <label
                                    style={{
                                        display: "flex",
                                        flexDirection: "column",
                                        gap: "4px",
                                    }}
                                >
                                    To
                                    <input
                                        type="date"
                                        value={reportToInput}
                                        min={reportFromInput || undefined}
                                        onChange={(e) =>
                                            setReportToInput(e.target.value)
                                        }
                                        style={{ padding: "8px" }}
                                    />
                                </label>

                                <button
                                    className="inventory-refresh-button"
                                    onClick={() =>
                                        applyReportRange(
                                            reportFromInput,
                                            reportToInput
                                        )
                                    }
                                >
                                    Apply Filter
                                </button>

                                <button
                                    className="inventory-refresh-button"
                                    onClick={() => applyReportRange("", "")}
                                    disabled={
                                        !reportHasRange &&
                                        !reportFromInput &&
                                        !reportToInput
                                    }
                                >
                                    Clear
                                </button>

                                <span
                                    aria-hidden="true"
                                    style={{
                                        width: "1px",
                                        alignSelf: "stretch",
                                        background: "#d8e0ea",
                                        margin: "0 4px",
                                    }}
                                />

                                <button
                                    className="inventory-refresh-button"
                                    onClick={() => applyReportPreset("today")}
                                >
                                    Today
                                </button>

                                <button
                                    className="inventory-refresh-button"
                                    onClick={() => applyReportPreset("week")}
                                >
                                    This Week
                                </button>

                                <button
                                    className="inventory-refresh-button"
                                    onClick={() => applyReportPreset("month")}
                                >
                                    This Month
                                </button>

                            </div>

                        </section>

                        <div className="go-summary">

                            <div className="go-summary-card">

                                <div className="go-card-icon purple">
                                    📝
                                </div>

                                <div>
                                    <p>Total Transactions</p>
                                    <h2>{reportClaimed.length}</h2>
                                    <span>Claimed reservations</span>
                                </div>

                            </div>

                            <div className="go-summary-card">

                                <div className="go-card-icon blue">
                                    📦
                                </div>

                                <div>
                                    <p>Total Quantity Sold</p>
                                    <h2>{totalItemsSold}</h2>
                                    <span>Items handed over</span>
                                </div>

                            </div>

                            <div className="go-summary-card">

                                <div className="go-card-icon green">
                                    ₱
                                </div>

                                <div>
                                    <p>Total Sales</p>
                                    <h2>
                                        ₱
                                        {totalSales.toLocaleString(undefined, {
                                            minimumFractionDigits: 2,
                                            maximumFractionDigits: 2,
                                        })}
                                    </h2>
                                    <span>From claimed reservations</span>
                                </div>

                            </div>

                            <div className="go-summary-card">

                                <div className="go-card-icon green">
                                    ₱
                                </div>

                                <div>
                                    <p>Average Transaction</p>
                                    <h2>
                                        ₱
                                        {averageTransaction.toLocaleString(
                                            undefined,
                                            {
                                                minimumFractionDigits: 2,
                                                maximumFractionDigits: 2,
                                            }
                                        )}
                                    </h2>
                                    <span>Per claimed reservation</span>
                                </div>

                            </div>

                        </div>

                        <section className="go-panel">

                            <div className="inventory-page-header">

                                <div>
                                    <h2>Inventory Overview</h2>
                                    <p>
                                        Current shared stock (not limited to the
                                        selected period).
                                    </p>
                                </div>

                            </div>

                            <div className="go-summary">

                                <div className="go-summary-card">

                                    <div className="go-card-icon blue">
                                        📦
                                    </div>

                                    <div>
                                        <p>Total Stock</p>
                                        <h2>{totalStock}</h2>
                                        <span>Not yet claimed</span>
                                    </div>

                                </div>

                                <div className="go-summary-card">

                                    <div className="go-card-icon green">
                                        ✓
                                    </div>

                                    <div>
                                        <p>Available Stock</p>
                                        <h2>{totalAvailableStock}</h2>
                                        <span>Can still be reserved</span>
                                    </div>

                                </div>

                                <div className="go-summary-card">

                                    <div className="go-card-icon purple">
                                        📝
                                    </div>

                                    <div>
                                        <p>Reserved Stock</p>
                                        <h2>{totalReservedStock}</h2>
                                        <span>Held by active reservations</span>
                                    </div>

                                </div>

                                <div className="go-summary-card">

                                    <div className="go-card-icon red">
                                        ⚠
                                    </div>

                                    <div>
                                        <p>Low Stock</p>
                                        <h2>{lowStockItems.length}</h2>
                                        <span>5 or fewer available</span>
                                    </div>

                                </div>

                            </div>

                        </section>

                        <section className="go-panel">

                            <div className="inventory-page-header">

                                <div>
                                    <h2>Reservation Status</h2>
                                    <p>
                                        Reservations made in the selected period,
                                        by current status.
                                    </p>
                                </div>

                            </div>

                            <div className="inventory-table-container">

                                <table className="inventory-table">

                                    <thead>
                                        <tr>
                                            <th>Status</th>
                                            <th>Number of Reservations</th>
                                        </tr>
                                    </thead>

                                    <tbody>

                                        {reportStatusRows.map((row) => (

                                            <tr key={row.label}>
                                                <td>{row.label}</td>
                                                <td>{row.count}</td>
                                            </tr>

                                        ))}

                                    </tbody>

                                </table>

                            </div>

                        </section>

                        <section className="go-panel">

                            <div className="inventory-page-header">

                                <div>
                                    <h2>Top Items</h2>
                                    <p>
                                        Most sold items in the selected period.
                                    </p>
                                </div>

                            </div>

                            <div className="inventory-table-container">

                                <table className="inventory-table">

                                    <thead>
                                        <tr>
                                            <th>Rank</th>
                                            <th>Item</th>
                                            <th>Quantity Sold</th>
                                            <th>Sales</th>
                                        </tr>
                                    </thead>

                                    <tbody>

                                        {topItems.length === 0 ? (

                                            <tr>

                                                <td
                                                    colSpan={4}
                                                    style={{
                                                        textAlign: "center",
                                                    }}
                                                >
                                                    No sales in this period.
                                                </td>

                                            </tr>

                                        ) : (

                                            topItems.map((item, index) => (

                                                <tr key={item.itemName}>

                                                    <td>{index + 1}</td>

                                                    <td>
                                                        <strong>
                                                            {item.itemName}
                                                        </strong>
                                                    </td>

                                                    <td>{item.quantity}</td>

                                                    <td>

                                                        ₱
                                                        {item.sales.toLocaleString(
                                                            undefined,
                                                            {
                                                                minimumFractionDigits:
                                                                    2,
                                                                maximumFractionDigits:
                                                                    2,
                                                            }
                                                        )}

                                                    </td>

                                                </tr>

                                            ))

                                        )}

                                    </tbody>

                                </table>

                            </div>

                        </section>

                        <section className="go-panel">

                            <div className="inventory-page-header">

                                <div>
                                    <h2>Low Stock Items</h2>
                                    <p>
                                        Items with 5 or fewer available
                                        units.
                                    </p>
                                </div>

                            </div>

                            <div className="inventory-table-container">

                                <table className="inventory-table">

                                    <thead>
                                        <tr>
                                            <th>Item</th>
                                            <th>Size</th>
                                            <th>Total Stock</th>
                                            <th>Reserved</th>
                                            <th>Available</th>
                                        </tr>
                                    </thead>

                                    <tbody>

                                        {lowStockItems.length === 0 ? (

                                            <tr>

                                                <td
                                                    colSpan={5}
                                                    style={{
                                                        textAlign: "center",
                                                    }}
                                                >
                                                    No low stock items.
                                                </td>

                                            </tr>

                                        ) : (

                                            lowStockItems.map((item) => (

                                                <tr key={item.id}>

                                                    <td>
                                                        <strong>
                                                            {item.itemName}
                                                        </strong>
                                                    </td>

                                                    <td>{item.size}</td>

                                                    <td>{item.totalStock}</td>

                                                    <td>
                                                        {item.reservedQuantity}
                                                    </td>

                                                    <td>

                                                        <strong>
                                                            {getAvailable(item)}
                                                        </strong>

                                                    </td>

                                                </tr>

                                            ))

                                        )}

                                    </tbody>

                                </table>

                            </div>

                        </section>

                        <section className="go-panel">

                            <div className="inventory-page-header">

                                <div>
                                    <h2>Sales</h2>
                                    <p>
                                        Completed reservations in the selected
                                        period, newest first
                                        {reportClaimed.length > 10
                                            ? ` (latest 10 of ${reportClaimed.length}; the Excel export has all of them)`
                                            : ""}
                                        .
                                    </p>
                                </div>

                            </div>

                            <div className="inventory-table-container">

                                <table className="inventory-table">

                                    <thead>
                                        <tr>
                                            <th>Reservation ID</th>
                                            <th>Student</th>
                                            <th>Items</th>
                                            <th>Amount</th>
                                            <th>Claimed At</th>
                                            <th>Status</th>
                                        </tr>
                                    </thead>

                                    <tbody>

                                        {reportClaimed.length === 0 ? (

                                            <tr>

                                                <td
                                                    colSpan={6}
                                                    style={{
                                                        textAlign: "center",
                                                    }}
                                                >
                                                    No completed sales in this
                                                    period.
                                                </td>

                                            </tr>

                                        ) : (

                                            reportClaimed
                                                .slice(0, 10)
                                                .map((reservation) => (

                                                    <tr key={reservation.id}>

                                                        <td>

                                                            <strong>
                                                                {
                                                                    reservation.reservationId
                                                                }
                                                            </strong>

                                                        </td>

                                                        <td>
                                                            {
                                                                reservation.fullName
                                                            }
                                                        </td>

                                                        <td>

                                                            {reservation.items
                                                                .map(
                                                                    (item) =>
                                                                        `${item.itemName} (${item.quantity})`
                                                                )
                                                                .join(", ")}

                                                        </td>

                                                        <td>

                                                            <strong>

                                                                ₱
                                                                {Number(
                                                                    reservation.totalAmount ||
                                                                    0
                                                                ).toLocaleString(
                                                                    undefined,
                                                                    {
                                                                        minimumFractionDigits:
                                                                            2,
                                                                        maximumFractionDigits:
                                                                            2,
                                                                    }
                                                                )}

                                                            </strong>

                                                        </td>

                                                        <td>
                                                            {new Date(
                                                                saleMillis(
                                                                    reservation
                                                                )
                                                            ).toLocaleString()}
                                                        </td>

                                                        <td>

                                                            <span
                                                                className={`status ${reservation.status.toLowerCase()}`}
                                                            >
                                                                {
                                                                    reservation.status
                                                                }
                                                            </span>

                                                        </td>

                                                    </tr>

                                                ))

                                        )}

                                    </tbody>

                                </table>

                            </div>

                        </section>

                    </section>

                )}

                {/* ========================= */}
                {/* TRANSACTIONS PAGE */}
                {/* ========================= */}

                {activePage === "Transactions" && (

                    <section className="go-content">

                        <section className="go-panel inventory-page">

                            <div className="inventory-page-header">

                                <div>
                                    <h2>Transactions</h2>
                                    <p>View all reservation transactions.</p>
                                </div>

                                <div
                                    style={{
                                        display: "flex",
                                        gap: "10px",
                                        alignItems: "center",
                                    }}
                                >

                                    <input
                                        type="text"
                                        placeholder="Search name, ID, stub..."
                                        value={transactionSearch}
                                        onChange={(e) =>
                                            setTransactionSearch(e.target.value)
                                        }
                                        style={{ padding: "8px" }}
                                    />

                                    <select
                                        value={transactionFilter}
                                        onChange={(e) =>
                                            setTransactionFilter(e.target.value)
                                        }
                                        style={{ padding: "8px" }}
                                    >
                                        <option value="All">All</option>
                                        <option value="Pending">Pending</option>
                                        <option value="Paid">Paid</option>
                                        <option value="Claimed">Claimed</option>
                                        <option value="Expired">Expired</option>
                                        <option value="Cancelled">Cancelled</option>
                                    </select>

                                    <button
                                        className="inventory-refresh-button"
                                        onClick={loadReservations}
                                    >
                                        ↻ Refresh
                                    </button>

                                </div>

                            </div>

                            {loadingReservations ? (

                                <p className="inventory-message">
                                    Loading transactions...
                                </p>

                            ) : filteredTransactions.length === 0 ? (

                                <p className="inventory-message">
                                    No transactions found.
                                </p>

                            ) : (

                                <div className="inventory-table-container">

                                    <table className="inventory-table">

                                        <thead>
                                            <tr>
                                                <th>Reservation ID</th>
                                                <th>Claim Stub ID</th>
                                                <th>Student</th>
                                                <th>Items</th>
                                                <th>Pickup</th>
                                                <th>Total</th>
                                                <th>Status</th>
                                                <th>Note</th>
                                            </tr>
                                        </thead>

                                        <tbody>

                                            {filteredTransactions.map(
                                                (reservation) => (

                                                    <tr key={reservation.id}>

                                                        <td>

                                                            <strong>
                                                                {
                                                                    reservation.reservationId
                                                                }
                                                            </strong>

                                                        </td>

                                                        <td>
                                                            {
                                                                reservation.claimStubId ||
                                                                "—"
                                                            }
                                                        </td>

                                                        <td>

                                                            <strong>
                                                                {
                                                                    reservation.fullName
                                                                }
                                                            </strong>

                                                            <br />

                                                            <small>
                                                                ID:{" "}
                                                                {
                                                                    reservation.studentId
                                                                }
                                                            </small>

                                                        </td>

                                                        <td>

                                                            {reservation.items.map(
                                                                (item, index) => (

                                                                    <div
                                                                        key={
                                                                            index
                                                                        }
                                                                        style={{
                                                                            marginBottom:
                                                                                "6px",
                                                                        }}
                                                                    >

                                                                        <strong>
                                                                            {
                                                                                item.itemName
                                                                            }
                                                                        </strong>

                                                                        <br />

                                                                        <small>

                                                                            Size:{" "}
                                                                            {
                                                                                item.size
                                                                            }

                                                                            {" | "}

                                                                            Qty:{" "}
                                                                            {
                                                                                item.quantity
                                                                            }

                                                                        </small>

                                                                    </div>

                                                                )
                                                            )}

                                                        </td>

                                                        <td>

                                                            <strong>
                                                                {
                                                                    reservation.pickupDate
                                                                }
                                                            </strong>

                                                            <br />


                                                        </td>

                                                        <td>

                                                            <strong>

                                                                ₱
                                                                {reservation.totalAmount.toLocaleString(
                                                                    undefined,
                                                                    {
                                                                        minimumFractionDigits:
                                                                            2,
                                                                        maximumFractionDigits:
                                                                            2,
                                                                    }
                                                                )}

                                                            </strong>

                                                        </td>

                                                        <td>

                                                            <span
                                                                className={`status ${reservation.status.toLowerCase()}`}
                                                            >
                                                                {
                                                                    reservation.status
                                                                }
                                                            </span>

                                                        </td>

                                                        <td>

                                                            {reservation.status.toLowerCase() ===
                                                                "cancelled"
                                                                ? reservation.cancellationReason ||
                                                                "—"
                                                                : "—"}

                                                        </td>

                                                    </tr>

                                                )
                                            )}

                                        </tbody>

                                    </table>

                                </div>

                            )}

                        </section>

                    </section>

                )}
                {activePage === "Profile" && (
                    <section className="go-content">
                        <MyProfile account={account} />
                    </section>
                )}

                {/* ========================= */}
                {/* OTHER PAGES */}
                {/* ========================= */}

                {activePage !== "Dashboard" &&
                    activePage !== "Inventory" &&
                    activePage !== "Requests" &&
                    activePage !== "Reservations" &&
                    activePage !== "Claiming" &&
                    activePage !== "Reports" &&
                    activePage !== "Transactions" &&
                    activePage !== "Profile" && (

                        <section className="go-content">

                            <section className="go-panel">

                                <h2>{activePage}</h2>

                                <p
                                    style={{
                                        marginTop: "10px",
                                        color: "#71849a",
                                    }}
                                >
                                    This section will be built next.
                                </p>

                            </section>

                        </section>

                    )}

                {/* ========================= */}
                {/* ADD REQUEST MODAL */}
                {/* ========================= */}

                {showAddRequestModal && (

                    <div
                        style={{
                            position: "fixed",
                            inset: 0,
                            backgroundColor: "rgba(0, 0, 0, 0.45)",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            zIndex: 99999,
                            padding: "20px",
                        }}
                    >

                        <div
                            style={{
                                background: "#ffffff",
                                width: "100%",
                                maxWidth: "900px",
                                maxHeight: "90vh",
                                overflowY: "auto",
                                borderRadius: "12px",
                                padding: "24px",
                                boxShadow: "0 10px 40px rgba(0,0,0,0.2)",
                            }}
                        >

                            <div
                                style={{
                                    display: "flex",
                                    justifyContent: "space-between",
                                    alignItems: "center",
                                    marginBottom: "20px",
                                }}
                            >

                                <div>

                                    <h2 style={{ margin: 0 }}>
                                        Add New Request
                                    </h2>

                                    <p
                                        style={{
                                            marginTop: "6px",
                                            color: "#71849a",
                                        }}
                                    >
                                        Create a new item reservation
                                        request.
                                    </p>

                                </div>

                                <button
                                    onClick={() => setShowAddRequestModal(false)}
                                    style={{
                                        border: "none",
                                        background: "transparent",
                                        fontSize: "24px",
                                        cursor: "pointer",
                                    }}
                                >
                                    ×
                                </button>

                            </div>

                            <div
                                style={{
                                    display: "grid",
                                    gridTemplateColumns:
                                        "repeat(2, minmax(0, 1fr))",
                                    gap: "16px",
                                }}
                            >

                                <div>

                                    <label>Reservation ID</label>

                                    <input
                                        type="text"
                                        value={newRequest.reservationId}
                                        placeholder="Leave blank to auto-generate"
                                        onChange={(e) =>
                                            setNewRequest((previous) => ({
                                                ...previous,
                                                reservationId:
                                                    e.target.value,
                                            }))
                                        }
                                        style={{
                                            width: "100%",
                                            padding: "10px",
                                            marginTop: "6px",
                                        }}
                                    />

                                </div>

                                <div>

                                    <label>Claim Stub ID</label>

                                    <input
                                        type="text"
                                        value={newRequest.claimStubId}
                                        placeholder="Leave blank for pending request"
                                        onChange={(e) =>
                                            setNewRequest((previous) => ({
                                                ...previous,
                                                claimStubId:
                                                    e.target.value,
                                            }))
                                        }
                                        style={{
                                            width: "100%",
                                            padding: "10px",
                                            marginTop: "6px",
                                        }}
                                    />

                                </div>

                                <div>

                                    <label>Full Name *</label>

                                    <input
                                        type="text"
                                        value={newRequest.fullName}
                                        onChange={(e) =>
                                            setNewRequest((previous) => ({
                                                ...previous,
                                                fullName: e.target.value,
                                            }))
                                        }
                                        style={{
                                            width: "100%",
                                            padding: "10px",
                                            marginTop: "6px",
                                        }}
                                    />

                                </div>

                                <div>

                                    <label>Student ID *</label>

                                    <input
                                        type="text"
                                        value={newRequest.studentId}
                                        onChange={(e) =>
                                            setNewRequest((previous) => ({
                                                ...previous,
                                                studentId: e.target.value,
                                            }))
                                        }
                                        style={{
                                            width: "100%",
                                            padding: "10px",
                                            marginTop: "6px",
                                        }}
                                    />

                                </div>

                                <div>

                                    <label>Mobile Number *</label>

                                    <input
                                        type="text"
                                        value={newRequest.mobileNumber}
                                        onChange={(e) =>
                                            setNewRequest((previous) => ({
                                                ...previous,
                                                mobileNumber:
                                                    e.target.value,
                                            }))
                                        }
                                        style={{
                                            width: "100%",
                                            padding: "10px",
                                            marginTop: "6px",
                                        }}
                                    />

                                </div>

                                <div>

                                    <label>Program *</label>

                                    <input
                                        type="text"
                                        value={newRequest.program}
                                        placeholder="e.g. BSIT"
                                        onChange={(e) =>
                                            setNewRequest((previous) => ({
                                                ...previous,
                                                program: e.target.value,
                                            }))
                                        }
                                        style={{
                                            width: "100%",
                                            padding: "10px",
                                            marginTop: "6px",
                                        }}
                                    />

                                </div>

                                <div>

                                    <label>Pickup Date *</label>

                                    <input
                                        type="date"
                                        value={newRequest.pickupDate}
                                        onChange={(e) =>
                                            setNewRequest((previous) => ({
                                                ...previous,
                                                pickupDate:
                                                    e.target.value,
                                            }))
                                        }
                                        style={{
                                            width: "100%",
                                            padding: "10px",
                                            marginTop: "6px",
                                        }}
                                    />

                                </div>

                                <div>

                                    <label>Status</label>

                                    {/* New requests always start Pending (awaiting payment). */}
                                    <input
                                        type="text"
                                        value="Pending"
                                        readOnly
                                        style={{
                                            width: "100%",
                                            padding: "10px",
                                            marginTop: "6px",
                                            background: "#f5f7fa",
                                        }}
                                    />

                                </div>

                                <div>

                                    <label>Total Amount</label>

                                    <input
                                        type="number"
                                        value={newRequest.totalAmount}
                                        readOnly
                                        style={{
                                            width: "100%",
                                            padding: "10px",
                                            marginTop: "6px",
                                            background: "#f5f7fa",
                                        }}
                                    />

                                </div>

                            </div>

                            <div style={{ marginTop: "24px" }}>

                                <h3>Requested Items</h3>

                                <p style={{ color: "#71849a" }}>
                                    Add at least one item to the request.
                                </p>

                                <div
                                    style={{
                                        display: "grid",
                                        gridTemplateColumns:
                                            "1.5fr 1.5fr 1fr 1fr 1fr auto",
                                        gap: "10px",
                                        alignItems: "end",
                                    }}
                                >

                                    <div>

                                        <label>Inventory Item *</label>

                                        <select
                                            value={newRequestItem.inventoryId}
                                            onChange={(e) => {
                                                const selectedItem =
                                                    inventory.find(
                                                        (item) =>
                                                            item.id ===
                                                            e.target.value
                                                    );

                                                setNewRequestItem({
                                                    inventoryId:
                                                        selectedItem?.id || "",
                                                    itemName:
                                                        selectedItem?.itemName ||
                                                        "",
                                                    price: Number(
                                                        selectedItem?.price || 0
                                                    ),
                                                    quantity: 1,
                                                    size:
                                                        selectedItem?.size || "",
                                                    subtotal: Number(
                                                        selectedItem?.price || 0
                                                    ),
                                                });
                                            }}
                                            style={{
                                                width: "100%",
                                                padding: "10px",
                                                marginTop: "6px",
                                            }}
                                        >

                                            <option value="">
                                                Select item
                                            </option>

                                            {filteredInventory.map((item) => (

                                                <option
                                                    key={item.id}
                                                    value={item.id}
                                                >

                                                    {item.itemName} -
                                                    {item.size} - ₱
                                                    {Number(
                                                        item.price || 0
                                                    ).toLocaleString()}
                                                    {" | Avail: "}
                                                    {item.availableStock}

                                                </option>

                                            ))}

                                        </select>

                                    </div>

                                    <div>

                                        <label>Item Name *</label>

                                        <input
                                            type="text"
                                            value={newRequestItem.itemName}
                                            readOnly
                                            style={{
                                                width: "100%",
                                                padding: "10px",
                                                marginTop: "6px",
                                                background: "#f5f7fa",
                                            }}
                                        />

                                    </div>

                                    <div>

                                        <label>Size *</label>

                                        <input
                                            type="text"
                                            value={newRequestItem.size}
                                            readOnly
                                            style={{
                                                width: "100%",
                                                padding: "10px",
                                                marginTop: "6px",
                                                background: "#f5f7fa",
                                            }}
                                        />

                                    </div>

                                    <div>

                                        <label>Price</label>

                                        <input
                                            type="number"
                                            value={newRequestItem.price}
                                            readOnly
                                            style={{
                                                width: "100%",
                                                padding: "10px",
                                                marginTop: "6px",
                                                background: "#f5f7fa",
                                            }}
                                        />

                                    </div>

                                    <div>

                                        <label>Quantity *</label>

                                        <input
                                            type="number"
                                            min="1"
                                            value={newRequestItem.quantity}
                                            onChange={(e) => {

                                                const quantity =
                                                    Math.max(
                                                        1,
                                                        Number(
                                                            e.target.value || 1
                                                        )
                                                    );

                                                setNewRequestItem(
                                                    (previous) => ({
                                                        ...previous,
                                                        quantity: quantity,
                                                        subtotal:
                                                            Number(
                                                                previous.price ||
                                                                0
                                                            ) * quantity,
                                                    })
                                                );
                                            }}
                                            style={{
                                                width: "100%",
                                                padding: "10px",
                                                marginTop: "6px",
                                            }}
                                        />

                                    </div>

                                    <button
                                        type="button"
                                        onClick={addRequestItem}
                                        style={{
                                            padding: "10px 14px",
                                            cursor: "pointer",
                                            border: "none",
                                            borderRadius: "6px",
                                            background: "#4f46e5",
                                            color: "#ffffff",
                                        }}
                                    >
                                        + Add
                                    </button>

                                </div>

                                <div style={{ marginTop: "18px" }}>

                                    {newRequest.items.length === 0 ? (

                                        <p style={{ color: "#71849a" }}>
                                            No items added yet.
                                        </p>

                                    ) : (

                                        <div className="inventory-table-container">

                                            <table className="inventory-table">

                                                <thead>

                                                    <tr>

                                                        <th>Item</th>
                                                        <th>Size</th>
                                                        <th>Price</th>
                                                        <th>Quantity</th>
                                                        <th>Subtotal</th>
                                                        <th>Action</th>

                                                    </tr>

                                                </thead>

                                                <tbody>

                                                    {newRequest.items.map(
                                                        (item, index) => (

                                                            <tr key={index}>

                                                                <td>
                                                                    {
                                                                        item.itemName
                                                                    }
                                                                </td>

                                                                <td>
                                                                    {item.size}
                                                                </td>

                                                                <td>

                                                                    ₱
                                                                    {Number(
                                                                        item.price ||
                                                                        0
                                                                    ).toLocaleString()}

                                                                </td>

                                                                <td>
                                                                    {
                                                                        item.quantity
                                                                    }
                                                                </td>


                                                                <td>

                                                                    ₱
                                                                    {Number(
                                                                        item.subtotal ||
                                                                        0
                                                                    ).toLocaleString(
                                                                        undefined,
                                                                        {
                                                                            minimumFractionDigits:
                                                                                2,
                                                                            maximumFractionDigits:
                                                                                2,
                                                                        }
                                                                    )}

                                                                </td>

                                                                <td>

                                                                    <button
                                                                        type="button"
                                                                        onClick={() =>
                                                                            removeRequestItem(
                                                                                index
                                                                            )
                                                                        }
                                                                        style={{
                                                                            cursor:
                                                                                "pointer",
                                                                        }}
                                                                    >
                                                                        Remove
                                                                    </button>

                                                                </td>

                                                            </tr>

                                                        )
                                                    )}

                                                </tbody>

                                            </table>

                                        </div>

                                    )}

                                </div>

                            </div>

                            <div
                                style={{
                                    display: "flex",
                                    justifyContent: "flex-end",
                                    gap: "10px",
                                    marginTop: "24px",
                                }}
                            >

                                <button
                                    type="button"
                                    onClick={() => setShowAddRequestModal(false)}
                                    style={{
                                        padding: "10px 18px",
                                        cursor: "pointer",
                                    }}
                                >
                                    Cancel
                                </button>

                                <button
                                    type="button"
                                    onClick={addNewRequest}
                                    style={{
                                        padding: "10px 18px",
                                        cursor: "pointer",
                                        border: "none",
                                        borderRadius: "6px",
                                        background: "#4f46e5",
                                        color: "#ffffff",
                                        fontWeight: 600,
                                    }}
                                >
                                    Save Request
                                </button>

                            </div>

                        </div>

                    </div>

                )}

                {/* ========================= */}
                {/* CANCEL RESERVATION MODAL */}
                {/* ========================= */}

                {showCancelModal && selectedReservationForCancel && (

                    <div
                        style={{
                            position: "fixed",
                            top: 0,
                            left: 0,
                            width: "100%",
                            height: "100%",
                            backgroundColor: "rgba(0, 0, 0, 0.5)",
                            display: "flex",
                            justifyContent: "center",
                            alignItems: "center",
                            zIndex: 9999,
                        }}
                    >

                        <div
                            style={{
                                backgroundColor: "white",
                                padding: "25px",
                                borderRadius: "10px",
                                width: "450px",
                                maxWidth: "90%",
                            }}
                        >

                            <h2>Cancel Reservation</h2>

                            <p>
                                Please provide a reason for cancelling
                                this reservation.
                            </p>

                            <p>

                                <strong>
                                    Reservation ID:
                                </strong>{" "}

                                {
                                    selectedReservationForCancel.reservationId
                                }

                            </p>

                            {isPaid(selectedReservationForCancel.status) && (

                                    <p
                                        style={{
                                            color: "#b91c1c",
                                            fontSize: "14px",
                                        }}
                                    >

                                        ⚠ This reservation is already
                                        paid. Cancelling it returns the
                                        reserved stock to inventory.

                                    </p>

                                )}

                            <label>
                                Note / Cancellation Reason
                            </label>

                            <textarea
                                value={cancellationReason}
                                onChange={(e) =>
                                    setCancellationReason(e.target.value)
                                }
                                placeholder="Enter the reason for cancellation..."
                                rows={5}
                                style={{
                                    width: "100%",
                                    padding: "10px",
                                    marginTop: "6px",
                                    marginBottom: "15px",
                                    resize: "vertical",
                                    boxSizing: "border-box",
                                }}
                            />

                            <div
                                style={{
                                    display: "flex",
                                    justifyContent: "flex-end",
                                    gap: "10px",
                                }}
                            >

                                <button
                                    onClick={() => {
                                        setShowCancelModal(false);
                                        setSelectedReservationForCancel(null);
                                        setCancellationReason("");
                                    }}
                                >
                                    Go Back
                                </button>

                                <button
                                    onClick={cancelReservation}
                                    disabled={!cancellationReason.trim()}
                                >
                                    Continue Cancellation
                                </button>

                            </div>

                        </div>

                    </div>

                )}

                {/* ========================= */}
                {/* EDIT STOCK MODAL */}
                {/* ========================= */}

                {showEditStockModal && selectedInventoryItem && (

                    <div
                        style={{
                            position: "fixed",
                            inset: 0,
                            backgroundColor: "rgba(0, 0, 0, 0.45)",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            zIndex: 9999,
                        }}
                    >

                        <div
                            style={{
                                backgroundColor: "#fff",
                                width: "500px",
                                maxWidth: "90%",
                                maxHeight: "90vh",
                                overflowY: "auto",
                                borderRadius: "12px",
                                padding: "25px",
                                boxShadow: "0 10px 30px rgba(0,0,0,0.2)",
                            }}
                        >

                            <h2>Edit Stock</h2>

                            <p
                                style={{
                                    color: "#666",
                                    marginBottom: "20px",
                                }}
                            >

                                One shared stock for every reservation.
                                Available is calculated automatically:
                                Total Stock − Reserved.

                            </p>

                            <div style={{ marginBottom: "15px" }}>

                                <label>Item</label>

                                <input
                                    type="text"
                                    value={`${selectedInventoryItem.itemName} - ${selectedInventoryItem.size}`}
                                    readOnly
                                    style={{
                                        width: "100%",
                                        padding: "10px",
                                        marginTop: "5px",
                                        boxSizing: "border-box",
                                    }}
                                />

                            </div>

                            <div style={{ marginBottom: "15px" }}>

                                <label>Price</label>

                                <input
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    value={editStock.price}
                                    onChange={(e) =>
                                        setEditStock({
                                            ...editStock,
                                            price: Number(e.target.value),
                                        })
                                    }
                                    style={{
                                        width: "100%",
                                        padding: "10px",
                                        marginTop: "5px",
                                        boxSizing: "border-box",
                                    }}
                                />

                            </div>

                            <div style={{ marginBottom: "15px" }}>

                                <label>Total Stock</label>

                                <input
                                    type="number"
                                    min="0"
                                    value={editStock.totalStock}
                                    onChange={(e) =>
                                        setEditStock({
                                            ...editStock,
                                            totalStock: Number(
                                                e.target.value
                                            ),
                                        })
                                    }
                                    style={{
                                        width: "100%",
                                        padding: "10px",
                                        marginTop: "5px",
                                        boxSizing: "border-box",
                                    }}
                                />

                            </div>

                            <div style={{ marginBottom: "15px" }}>

                                <label>Reserved (held by active reservations)</label>

                                <input
                                    type="number"
                                    value={liveEditItem?.reservedQuantity ?? 0}
                                    readOnly
                                    style={{
                                        width: "100%",
                                        padding: "10px",
                                        marginTop: "5px",
                                        boxSizing: "border-box",
                                        background: "#f5f7fa",
                                    }}
                                />

                                <small
                                    style={{
                                        color: "#71849a",
                                        display: "block",
                                        marginTop: "4px",
                                    }}
                                >

                                    Changes on its own as students reserve,
                                    reservations expire or are cancelled, and
                                    items are claimed. Total Stock cannot be
                                    less than this.

                                </small>

                            </div>

                            <div style={{ marginBottom: "20px" }}>

                                <label>Available (calculated)</label>

                                <input
                                    type="number"
                                    value={Math.max(
                                        0,
                                        editStock.totalStock -
                                        (liveEditItem?.reservedQuantity ?? 0)
                                    )}
                                    readOnly
                                    style={{
                                        width: "100%",
                                        padding: "10px",
                                        marginTop: "5px",
                                        boxSizing: "border-box",
                                        background: "#f5f7fa",
                                    }}
                                />

                            </div>

                            <div
                                style={{
                                    display: "flex",
                                    justifyContent: "flex-end",
                                    gap: "10px",
                                }}
                            >

                                <button
                                    onClick={() => {
                                        setShowEditStockModal(false);
                                        setSelectedInventoryItem(null);
                                    }}
                                >
                                    Cancel
                                </button>

                                <button onClick={saveEditedStock}>
                                    Save Changes
                                </button>

                            </div>

                        </div>

                    </div>

                )}

            </main>

        </div>

    );
}

export default GeneralOfficeDashboard;
