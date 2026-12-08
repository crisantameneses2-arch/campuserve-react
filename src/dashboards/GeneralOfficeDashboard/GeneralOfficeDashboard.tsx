import { useEffect, useRef, useState } from "react";
import CampuServeLogo from "../../components/CampuServeLogo";
import { useNotifications } from "../../hooks/useNotifications";
import {
    markNotificationRead,
    roleAudience,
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
    updateDoc,
   // addDoc,
    serverTimestamp,
    runTransaction,
} from "firebase/firestore";

import { db } from "../../../firebase";
import { logActivity } from "../../services/activityLog";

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

type InventoryItem = {
    id: string;
    itemName: string;
    size: string;
    price: number;

    totalStock: number;
    onlineStock: number;
    walkInStock: number;

    availableOnline: number;
    availableWalkIn: number;

    reservedQuantity: number;
    soldOnline: number;
    soldWalkIn: number;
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
    purchaseType: "Walk-in" | "Online";
};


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

    const [reportType, setReportType] =
        useState<"All" | "Online" | "Walk-in">("All");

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
        status: "Unpaid",
        totalAmount: 0,
        items: [] as ReservationItem[],
    });

    const [newRequestItem, setNewRequestItem] = useState<ReservationItem>({
        inventoryId: "",
        itemName: "",
        price: 0,
        quantity: 1,
        size: "",
        subtotal: 0,
        purchaseType: "Walk-in",
    });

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

    const [editStock, setEditStock] = useState({
        price: 0,
        totalStock: 0,
        onlineStock: 0,
        walkInStock: 0,
        reservedQuantity: 0,
    });

    const openEditStockModal = (item: InventoryItem) => {
        setSelectedInventoryItem(item);

        setEditStock({
            price: Number(item.price || 0),
            totalStock: Number(item.totalStock || 0),
            onlineStock: Number(item.onlineStock || 0),
            walkInStock: Number(item.walkInStock || 0),
            reservedQuantity: Number(item.reservedQuantity || 0),
        });
        setShowEditStockModal(true);
    };

    // =========================
    // SAVE EDITED STOCK
    // =========================

    const saveEditedStock = async () => {

        if (!selectedInventoryItem) {
            return;
        }

        if (
            editStock.price < 0 ||
            editStock.totalStock < 0 ||
            editStock.reservedQuantity < 0
        ) {
            alert("Stock values cannot be negative.");
            return;
        }

        if (editStock.reservedQuantity > editStock.totalStock) {
            alert("Reserved quantity cannot be greater than total stock.");
            return;
        }
        if (editStock.walkInStock > editStock.totalStock) {
            alert("Walk-in stock cannot be greater than total stock.");
            return;
        }

        const onlineStock = editStock.totalStock - editStock.walkInStock;

        if (editStock.reservedQuantity > onlineStock) {
            alert("Reserved quantity cannot be greater than online stock.");
            return;
        }

        try {

            await updateDoc(
                doc(db, "inventory", selectedInventoryItem.id),
                {
                    price: Number(editStock.price),
                    totalStock: Number(editStock.totalStock),

                    onlineStock:
                        Number(editStock.totalStock) - Number(editStock.walkInStock),
                    walkInStock: Number(editStock.walkInStock),

                    availableOnline: Math.max(
                        0,
                        Number(editStock.totalStock) -
                        Number(editStock.walkInStock) -
                        Number(editStock.reservedQuantity)
                    ),

                    availableWalkIn: Number(editStock.walkInStock),

                    reservedQuantity: Number(editStock.reservedQuantity),
                }
            );

            await logActivity(
                logActor,
                "INVENTORY_UPDATED",
                `Updated stock for ${selectedInventoryItem.itemName} (${selectedInventoryItem.size}).`,
                {
                    price: Number(editStock.price),
                    totalStock: Number(editStock.totalStock),
                    reservedQuantity: Number(editStock.reservedQuantity),
                }
            );

            setShowEditStockModal(false);
            setSelectedInventoryItem(null);

            await loadInventory();

        } catch (error) {

            console.error("Error updating stock:", error);
            alert("Failed to update stock.");
        }
    };

    // =========================
    // LOAD INVENTORY
    // =========================

    useEffect(() => {

        if (
            activePage === "Inventory" ||
            activePage === "Requests" ||
            activePage === "Reports"
        ) {
            loadInventory();
        }

    }, [activePage]);

    const loadInventory = async () => {

        setLoadingInventory(true);

        try {

            const inventorySnapshot = await getDocs(
                collection(db, "inventory")
            );

            const inventoryData: InventoryItem[] =
                inventorySnapshot.docs.map((document) => {

                    const data = document.data() as any;

                    return {
                        id: document.id,
                        itemName: data.itemName || "",
                        size: data.size || "",
                        price: Number(data.price) || 0,

                        totalStock: Number(data.totalStock) || 0,
                        onlineStock: Number(data.onlineStock) || 0,
                        walkInStock: Number(data.walkInStock) || 0,

                        availableOnline: Number(data.availableOnline) || 0,
                        availableWalkIn: Number(data.availableWalkIn) || 0,

                        reservedQuantity: Number(data.reservedQuantity) || 0,
                        soldOnline: Number(data.soldOnline) || 0,
                        soldWalkIn: Number(data.soldWalkIn) || 0,

                        status: data.status || "In Stock",
                    };
                });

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

    useEffect(() => {

        if (
            activePage === "Reservations" ||
            activePage === "Requests" ||
            activePage === "Claiming" ||
            activePage === "Dashboard" ||
            activePage === "Transactions" ||
            activePage === "Reports"
        ) {
            loadReservations();
        }

    }, [activePage]);

    const expireOldReservations = async () => {
        try {
            const snapshot = await getDocs(
                collection(db, "itemReservations")
            );

            const expirationTime = 72 * 60 * 60 * 1000;
            const now = Date.now();

            for (const reservationDoc of snapshot.docs) {
                const reservation = reservationDoc.data();

                const createdAt = reservation.createdAt?.toMillis
                    ? reservation.createdAt.toMillis()
                    : null;

                const paymentStatus = String(
                    reservation.payment_status || "UNPAID"
                ).toUpperCase();

                const status = String(
                    reservation.status || ""
                ).toLowerCase();

                // Only expire unpaid reservations older than 72 hours.
                if (
                    !createdAt ||
                    now - createdAt < expirationTime ||
                    (paymentStatus === "PAID" || status === "paid") ||
                    ["claimed", "completed", "cancelled", "expired"].includes(status) ||
                    reservation.stockReserved !== true
                ) {
                    continue;
                }

                await runTransaction(db, async (transaction) => {
                    const currentReservation = await transaction.get(
                        reservationDoc.ref
                    );

                    if (!currentReservation.exists()) return;

                    const currentData = currentReservation.data();


                    const currentStatus = String(
                        currentData.status || ""
                    ).toLowerCase();

                    const currentPaymentStatus = String(
                        currentData.payment_status || "UNPAID"
                    ).toUpperCase();

                    const currentCreatedAt =
                        currentData.createdAt?.toMillis
                            ? currentData.createdAt.toMillis()
                            : null;

                    if (
                        currentData.stockReserved !== true ||
                        !currentCreatedAt ||
                        Date.now() - currentCreatedAt < expirationTime ||
                        (currentPaymentStatus === "PAID" || currentStatus === "paid") ||
                        ["claimed", "completed", "cancelled", "expired"].includes(currentStatus)
                    ) {
                        return; 
                    }

                    const quantities = new Map<string, {
                        online: number;
                        walkIn: number;
                    }>();

                    for (const item of currentData.items || []) {
                        if (!item.inventoryId) continue;

                        const quantity = Number(item.quantity) || 0;
                        if (quantity <= 0) continue;

                        const existing = quantities.get(item.inventoryId) || {
                            online: 0,
                            walkIn: 0,
                        };

                        if (item.purchaseType === "Walk-in") {
                            existing.walkIn += quantity;
                        } else {
                            existing.online += quantity;
                        }

                        quantities.set(item.inventoryId, existing);
                    }

                    const inventoryUpdates = [];

                    // Read all inventory documents before writing.
                    for (const [inventoryId, quantity] of quantities) {
                        const inventoryRef = doc(
                            db,
                            "inventory",
                            inventoryId
                        );

                        const inventorySnapshot = await transaction.get(
                            inventoryRef
                        );

                        if (!inventorySnapshot.exists()) {
                            throw new Error(
                                `Inventory item ${inventoryId} not found. Reservation was not expired.`
                            );
                        }

                        inventoryUpdates.push({
                            ref: inventoryRef,
                            data: inventorySnapshot.data(),
                            quantity,
                        });
                    }

                    // Restore the reserved stock.
                    for (const update of inventoryUpdates) {
                        const data = update.data;

                        transaction.update(update.ref, {
                            availableOnline:
                                Number(data.availableOnline || 0) +
                                update.quantity.online,

                            availableWalkIn:
                                Number(data.availableWalkIn || 0) +
                                update.quantity.walkIn,

                            reservedQuantity: Math.max(
                                0,
                                Number(data.reservedQuantity || 0) -
                                update.quantity.online -
                                update.quantity.walkIn
                            ),
                        });
                    }

                    transaction.update(reservationDoc.ref, {
                        status: "Expired",
                        stockReserved: false,
                        expiredAt: serverTimestamp(),
                    });
                });
            }

        } catch (error) {
            console.error("Error expiring old reservations:", error);
        }
    };


    const loadReservations = async () => {

        setLoadingReservations(true);

        try {
            await expireOldReservations();


            const reservationSnapshot = await getDocs(
                collection(db, "itemReservations")
            );

            const reservationData: ItemReservation[] =
                reservationSnapshot.docs.map((document) => {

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

                                purchaseType:
                                    item.purchaseType === "Walk-in"
                                        ? "Walk-in"
                                        : "Online",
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

                        items: items,
                    };
                });

            reservationData.sort((a, b) => {

                const dateA =
                    a.createdAt?.toMillis
                        ? a.createdAt.toMillis()
                        : 0;

                const dateB =
                    b.createdAt?.toMillis
                        ? b.createdAt.toMillis()
                        : 0;

                return dateB - dateA;
            });

            setReservations(reservationData);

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
        const unsubscribe = onSnapshot(
            collection(db, "itemReservations"),
            (snapshot) => {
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

            await logActivity(
                logActor,
                "RESERVATION_PICKUP_UPDATED",
                `Changed the pickup date of reservation ${reservationId}.`,
                { pickupDate: newPickupDate }
            );

            await loadReservations();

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

                if (reservationData.status?.toLowerCase() === "cancelled") {
                    throw new Error("This reservation is already cancelled.");
                }

                stockWasReserved = reservationData.stockReserved === true;

                const items = reservationData.items || [];

                const purchaseType = items[0]?.purchaseType || "Online";

                // Group quantities by inventory ID
                const quantities = new Map<string, number>();

                for (const item of items) {
                    if (!item.inventoryId) continue;

                    if ((item.purchaseType || "Online") !== purchaseType) {
                        throw new Error(
                            "A reservation cannot contain different purchase types."
                        );
                    }

                    const quantity = Number(item.quantity || 0);

                    if (quantity <= 0) continue;

                    quantities.set(
                        item.inventoryId,
                        (quantities.get(item.inventoryId) || 0) + quantity
                    );
                }

                // Read inventory documents
                const inventorySnapshots = [];

                for (const [inventoryId, quantity] of quantities) {
                    const inventoryRef = doc(db, "inventory", inventoryId);
                    const snapshot = await transaction.get(inventoryRef);

                    if (!snapshot.exists()) {
                        throw new Error(
                            `Inventory item not found: ${inventoryId}`
                        );
                    }

                    inventorySnapshots.push({
                        ref: inventoryRef,
                        data: snapshot.data(),
                        quantity,
                        inventoryId,
                    });
                }

                // Release reserved stock
                if (stockWasReserved) {
                    for (const item of inventorySnapshots) {
                        const reservedQuantity = Number(
                            item.data.reservedQuantity ?? 0
                        );

                        if (reservedQuantity < item.quantity) {
                            throw new Error(
                                `Invalid reserved quantity for ${item.inventoryId}.`
                            );
                        }

                        if (purchaseType === "Walk-in") {
                            transaction.update(item.ref, {
                                availableWalkIn:
                                    Number(item.data.availableWalkIn ?? 0) +
                                    item.quantity,

                                reservedQuantity:
                                    reservedQuantity - item.quantity,
                            });
                        } else {
                            transaction.update(item.ref, {
                                availableOnline:
                                    Number(item.data.availableOnline ?? 0) +
                                    item.quantity,

                                reservedQuantity:
                                    reservedQuantity - item.quantity,
                            });
                        }
                    }
                }

                transaction.update(reservationRef, {
                    status: "Cancelled",
                    cancellationReason: cancellationReason.trim(),
                    stockReserved: false,
                });
            });

            await logActivity(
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

            await loadReservations();
            await loadInventory();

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
    // UPDATE STATUS TO PENDING
    // =========================


    const updateStatusToPending = async (
        reservationId: string
    ) => {
        try {
            await runTransaction(db, async (transaction) => {

                const reservationRef = doc(
                    db,
                    "itemReservations",
                    reservationId
                );

                const reservationSnap =
                    await transaction.get(reservationRef);

                if (!reservationSnap.exists()) {
                    throw new Error("Reservation not found.");
                }

                const reservationData = reservationSnap.data();

                if (
                    reservationData.status?.toLowerCase() === "pending" ||
                    reservationData.status?.toLowerCase() === "approved"
                ) {
                    throw new Error(
                        "This reservation has already been processed."
                    );
                }

                // Stock was already reserved when the student submitted.
                transaction.update(reservationRef, {
                    status: "Pending",
                });
            });

            await loadReservations();
            await loadInventory();

            alert(
                "Reservation moved to Pending successfully."
            );

        } catch (error) {
            console.error(
                "Error updating reservation to pending:",
                error
            );

            alert(
                error instanceof Error
                    ? error.message
                    : "Failed to update reservation."
            );
        }
    };


    // =========================
    // COMPLETE / APPROVE
    // RESERVATION
    // =========================

    // =========================

    const completeReservation = async (
        reservationId: string
    ) => {

        try {

            const reservation =
                reservations.find(
                    (item) => item.id === reservationId
                );

            if (!reservation) {
                alert("Reservation not found.");
                return;
            }

            if (!reservation.claimStubId) {
                alert(
                    "No claiming code found. Please ask the Cashier to confirm payment."
                );
                return;
            }

            if (
                reservation.status?.toLowerCase() ===
                "approved"
            ) {
                alert("This reservation is already approved.");
                return;
            }



            // =========================
            // CONFIRM RELEASE DATE
            // =========================

            const confirmCompletion = window.confirm(
                "Before completing this reservation, please confirm:\n\n" +
                "Has the claiming/release date already been set correctly?\n\n" +
                "Click OK to proceed or Cancel to review the date."
            );

            if (!confirmCompletion) {
                return;
            }

            // =========================
            // DEDUCT STOCK + ADD TO
            // RESERVED / SOLD COUNTERS
            // =========================



            // =========================
            // UPDATE RESERVATION
            // =========================

            await updateDoc(
                doc(db, "itemReservations", reservationId),
                {
                    status: "approved",
                }
            );

            await logActivity(
                logActor,
                "RESERVATION_APPROVED",
                `Approved reservation ${reservationId}.`
            );

            await loadReservations();
            await loadInventory();
            alert(
                "Reservation approved successfully."
            );
        } catch (error) {

            console.error(
                "Error completing reservation:",
                error
            );
            alert("Failed to approve reservation.");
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
            !newRequestItem.purchaseType ||
            newRequestItem.quantity <= 0
        ) {
            alert("Please complete the item details.");
            return;
        }

        // =========================
        // CHECK AVAILABLE STOCK
        // =========================

        const inventoryItem = inventory.find(
            (item) => item.id === newRequestItem.inventoryId
        );

        if (inventoryItem) {
            const available =
                newRequestItem.purchaseType === "Walk-in"
                    ? Number(inventoryItem.availableWalkIn ?? 0)
                    : Number(inventoryItem.availableOnline ?? 0);

            if (newRequestItem.quantity > available) {
                alert(
                    `Not enough ${newRequestItem.purchaseType} stock for ${inventoryItem.itemName}.\n\n` +
                    `Available: ${available}`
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
            purchaseType: newRequestItem.purchaseType,
        };

        setNewRequest((previous) => ({
            ...previous,
            items: [...previous.items, itemToAdd],
            totalAmount: previous.totalAmount + subtotal,
        }));

        setNewRequestItem({
            inventoryId: "",
            itemName: "",
            price: 0,
            quantity: 1,
            size: "",
            subtotal: 0,
            purchaseType: "Walk-in",
        });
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
    // CLAIM RESERVATION
    // =========================
    //
    // STATUS and reserveditem deduction
    // STOCK WAS ALREADY
    // DEDUCTED AT APPROVE.
    //


    const claimReservation = async (reservationId: string) => {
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

                if (reservationData.status?.toLowerCase() !== "approved") {
                    throw new Error(
                        "Only approved reservations can be marked as claimed."
                    );
                }

                if (reservationData.stockReserved !== true) {
                    throw new Error(
                        "This reservation does not have reserved stock."
                    );
                }

                const items = reservationData.items || [];

                if (items.length === 0) {
                    throw new Error("This reservation has no items.");
                }

                const purchaseType = items[0].purchaseType || "Online";

                const quantities = new Map<string, number>();

                for (const item of items) {
                    if (!item.inventoryId) continue;

                    if ((item.purchaseType || "Online") !== purchaseType) {
                        throw new Error(
                            "A reservation cannot contain different purchase types."
                        );
                    }

                    const quantity = Number(item.quantity || 0);

                    if (quantity <= 0) continue;

                    quantities.set(
                        item.inventoryId,
                        (quantities.get(item.inventoryId) || 0) + quantity
                    );
                }

                // Read all inventory documents first
                const inventorySnapshots = [];

                for (const [inventoryId, quantity] of quantities) {
                    const inventoryRef = doc(db, "inventory", inventoryId);
                    const snapshot = await transaction.get(inventoryRef);

                    if (!snapshot.exists()) {
                        throw new Error(
                            `Inventory item not found: ${inventoryId}`
                        );
                    }

                    inventorySnapshots.push({
                        ref: inventoryRef,
                        data: snapshot.data(),
                        quantity,
                        inventoryId,
                    });
                }

                // Deduct physical stock
                for (const item of inventorySnapshots) {
                    const totalStock = Number(item.data.totalStock ?? 0);
                    const reservedQuantity = Number(
                        item.data.reservedQuantity ?? 0
                    );

                    if (
                        totalStock < item.quantity ||
                        reservedQuantity < item.quantity
                    ) {
                        throw new Error(
                            `Invalid stock quantity for ${item.inventoryId}.`
                        );
                    }

                    transaction.update(item.ref, {
                        totalStock: totalStock - item.quantity,
                        reservedQuantity:
                            reservedQuantity - item.quantity,
                    });
                }

                transaction.update(reservationRef, {
                    status: "Claimed",
                    claimedAt: serverTimestamp(),
                    stockReserved: false,
                });
            });

            await logActivity(
                logActor,
                "RESERVATION_CLAIMED",
                `Marked reservation ${reservationId} as claimed.`
            );

            await loadReservations();
            await loadInventory();

            alert(
                "Reservation successfully claimed! Inventory has been updated."
            );

        } catch (error) {
            console.error("Error claiming reservation:", error);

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


    const addNewRequest = async () => {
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
                purchaseType: item.purchaseType || "Online",
            }));

            // Validate item quantities
            for (const item of reservationItems) {
                if (!item.inventoryId || item.quantity <= 0) {
                    throw new Error("Invalid reservation item or quantity.");
                }
            }

            // Group quantities by inventory and purchase type
            const quantities = new Map<
                string,
                { inventoryId: string; purchaseType: string; quantity: number }
            >();

            for (const item of reservationItems) {
                const key = `${item.inventoryId}|${item.purchaseType}`;

                const existing = quantities.get(key);

                if (existing) {
                    existing.quantity += item.quantity;
                } else {
                    quantities.set(key, {
                        inventoryId: item.inventoryId,
                        purchaseType: item.purchaseType,
                        quantity: item.quantity,
                    });
                }
            }

            // Create reservation document reference
            const reservationRef = doc(
                collection(db, "itemReservations")
            );

            await runTransaction(db, async (transaction) => {
                // Get all required inventory documents first
                const inventoryIds = [
                    ...new Set(reservationItems.map((item) => item.inventoryId)),
                ];

                const inventorySnapshots = new Map();

                for (const inventoryId of inventoryIds) {
                    const inventoryRef = doc(db, "inventory", inventoryId);
                    const snapshot = await transaction.get(inventoryRef);

                    if (!snapshot.exists()) {
                        throw new Error(
                            `Inventory item not found: ${inventoryId}`
                        );
                    }

                    inventorySnapshots.set(inventoryId, {
                        ref: inventoryRef,
                        data: snapshot.data(),
                    });
                }

                // Calculate stock changes
                const stockChanges = new Map<
                    string,
                    {
                        availableOnline: number;
                        availableWalkIn: number;
                        reservedQuantity: number;

                    }
                >();

                for (const inventoryId of inventoryIds) {
                    stockChanges.set(inventoryId, {
                        availableOnline: 0,
                        availableWalkIn: 0,
                        reservedQuantity: 0,

                    });
                }

                // Check availability and calculate holds
                for (const item of quantities.values()) {
                    const inventory = inventorySnapshots.get(item.inventoryId);
                    const changes = stockChanges.get(item.inventoryId);

                    if (!inventory || !changes) {
                        throw new Error("Inventory information is missing.");
                    }

                    if (item.purchaseType === "Walk-in") {
                        const availableWalkIn = Number(
                            inventory.data.availableWalkIn ?? 0
                        );

                        if (availableWalkIn < item.quantity) {
                            throw new Error(
                                `Not enough Walk-in stock. Available: ${availableWalkIn}`
                            );
                        }

                        changes.availableWalkIn -= item.quantity;
                        changes.reservedQuantity += item.quantity;

                    } else {
                        const availableOnline = Number(
                            inventory.data.availableOnline ?? 0
                        );

                        if (availableOnline < item.quantity) {
                            throw new Error(
                                `Not enough Online stock. Available: ${availableOnline}`
                            );
                        }

                        changes.availableOnline -= item.quantity;
                        changes.reservedQuantity += item.quantity;
                    };
                    transaction.update(inventory.ref, {
                        availableOnline:
                            Number(inventory.data.availableOnline ?? 0) +
                            changes.availableOnline,

                        availableWalkIn:
                            Number(inventory.data.availableWalkIn ?? 0) +
                            changes.availableWalkIn,

                        reservedQuantity:
                            Number(inventory.data.reservedQuantity ?? 0) +
                            changes.reservedQuantity,


                    });
                }

                // Create reservation
                transaction.set(reservationRef, {
                    reservationId,

                    claimStubId: newRequest.claimStubId.trim(),

                    fullName: newRequest.fullName.trim(),
                    studentId: newRequest.studentId.trim(),
                    mobileNumber: newRequest.mobileNumber.trim(),
                    program: newRequest.program.trim(),

                    pickupDate: newRequest.pickupDate,

                    status: newRequest.status || "Unpaid",

                    totalAmount: Number(newRequest.totalAmount || 0),

                    items: reservationItems,

                    stockReserved: true,
                    reservedAt: serverTimestamp(),
                    createdAt: serverTimestamp(),
                });
            });

            await logActivity(
                logActor,
                "RESERVATION_CREATED",
                `Entered a new reservation ${reservationId}.`,
                {
                    totalAmount: Number(newRequest.totalAmount || 0),
                    itemCount: newRequest.items.length,
                }
            );

            alert("New request added successfully. Stock has been reserved.");

            setShowAddRequestModal(false);

            setNewRequest({
                reservationId: "",
                claimStubId: "",
                fullName: "",
                studentId: "",
                mobileNumber: "",
                program: "",
                pickupDate: "",
                status: "Unpaid",
                totalAmount: 0,
                items: [],
            });

            setNewRequestItem({
                inventoryId: "",
                itemName: "",
                price: 0,
                quantity: 1,
                size: "",
                subtotal: 0,
                purchaseType: "Walk-in",
            });

            await loadReservations();
            await loadInventory();

        } catch (error) {
            console.error("Error adding new request:", error);

            alert(
                error instanceof Error
                    ? error.message
                    : "Failed to add request. Please try again."
            );
        }
    };


    // =========================
    // COUNT RESERVATIONS
    // =========================

    const pendingReservations =
        reservations.filter(
            (reservation) =>
                reservation.status.toLowerCase() === "unpaid"
        );

    const approvedReservations =
        reservations.filter(
            (reservation) =>
                reservation.status.toLowerCase() ===
                "pending" ||
                reservation.status.toLowerCase() === "paid" ||
                reservation.status.toLowerCase() === "approved"
        );

    const claimedReservations =
        reservations.filter(
            (reservation) =>
                reservation.status.toLowerCase() === "claimed"
        );

    const [showCancelModal, setShowCancelModal] = useState(false);
    const [selectedReservationForCancel, setSelectedReservationForCancel] =
        useState<ItemReservation | null>(null);
    const [cancellationReason, setCancellationReason] = useState("");

    // =========================
    // REPORT FILTER HELPERS
    // =========================

    const itemMatchesReport = (item: ReservationItem) =>
        reportType === "All" || item.purchaseType === reportType;

    const reservationMatchesReport = (reservation: ItemReservation) =>
        reservation.items.some(itemMatchesReport);

    const getReportItems = (reservation: ItemReservation) =>
        reservation.items.filter(itemMatchesReport);

    const getReportAmount = (reservation: ItemReservation) =>
        getReportItems(reservation).reduce(
            (total, item) => total + Number(item.subtotal || 0),
            0
        );

    const getTypeStats = (type: "All" | "Online" | "Walk-in") => {

        const matches = (item: ReservationItem) =>
            type === "All" || item.purchaseType === type;

        const matchingReservations = claimedReservations.filter(
            (reservation) => reservation.items.some(matches)
        );

        const sales = matchingReservations.reduce(
            (total, reservation) =>
                total +
                reservation.items
                    .filter(matches)
                    .reduce(
                        (sum, item) => sum + Number(item.subtotal || 0),
                        0
                    ),
            0
        );

        const quantity = matchingReservations.reduce(
            (total, reservation) =>
                total +
                reservation.items
                    .filter(matches)
                    .reduce(
                        (sum, item) => sum + Number(item.quantity || 0),
                        0
                    ),
            0
        );

        return {
            transactions: matchingReservations.length,
            sales,
            quantity,
            average:
                matchingReservations.length > 0
                    ? sales / matchingReservations.length
                    : 0,
        };
    };

    // =========================
    // REPORT STATISTICS
    // =========================

    const currentStats = getTypeStats(reportType);

    const totalSales = currentStats.sales;
    const totalItemsSold = currentStats.quantity;
    const averageTransaction = currentStats.average;

    const reportAllReservations =
        reservations.filter(reservationMatchesReport);

    const reportPending =
        pendingReservations.filter(reservationMatchesReport);

    const reportApproved =
        approvedReservations.filter(reservationMatchesReport);

    const reportClaimed =
        claimedReservations.filter(reservationMatchesReport);

    const reportCancelled =
        reservations
            .filter(
                (reservation) =>
                    reservation.status.toLowerCase() === "cancelled"
            )
            .filter(reservationMatchesReport);

    // =========================
    // REPORT INVENTORY
    // =========================
    //
    // AVAILABLE IS ALWAYS
    // DERIVED, NEVER STORED:
    //
    //  available = totalStock - reservedQuantity
    //
    // =========================

    const getAvailable = (item: InventoryItem) =>
        Math.max(
            0,
            Number(item.totalStock || 0) -
            Number(item.reservedQuantity || 0)
        );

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

        getReportItems(reservation).forEach((item) => {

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

    const filteredApproved = approvedReservations.filter((reservation) =>
        matchesReservationSearch(reservation, reservationSearch)
    );

    const filteredClaimed = claimedReservations.filter((reservation) =>
        matchesReservationSearch(reservation, claimingSearch)
    );

    const filteredTransactions = reservations.filter((reservation) => {

        const matchesStatus =
            transactionFilter === "All" ||
            reservation.status.toLowerCase() ===
            transactionFilter.toLowerCase();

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
                                    <span>Needs review</span>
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
                                    <p>Approved Reservations</p>
                                    <h2>{approvedReservations.length}</h2>
                                    <span>Ready for processing</span>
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

                                <div className="inventory-item">

                                    <div className="inventory-info">
                                        <h3>PE Uniform</h3>
                                        <p>870 total stock</p>
                                    </div>

                                    <div className="stock-bar">
                                        <div
                                            className="stock-progress"
                                            style={{ width: "78%" }}
                                        ></div>
                                    </div>

                                    <span>78%</span>

                                </div>

                                <div className="inventory-item">

                                    <div className="inventory-info">
                                        <h3>School Uniform</h3>
                                        <p>2,300 total stock</p>
                                    </div>

                                    <div className="stock-bar">
                                        <div
                                            className="stock-progress"
                                            style={{ width: "84%" }}
                                        ></div>
                                    </div>

                                    <span>84%</span>

                                </div>

                                <div className="inventory-item">

                                    <div className="inventory-info">
                                        <h3>ROTC Uniform</h3>
                                        <p>1,250 total stock</p>
                                    </div>

                                    <div className="stock-bar">
                                        <div
                                            className="stock-progress"
                                            style={{ width: "70%" }}
                                        ></div>
                                    </div>

                                    <span>70%</span>

                                </div>

                                <div className="inventory-item">

                                    <div className="inventory-info">
                                        <h3>ID Lace</h3>
                                        <p>600 total stock</p>
                                    </div>

                                    <div className="stock-bar">
                                        <div
                                            className="stock-progress"
                                            style={{ width: "60%" }}
                                        ></div>
                                    </div>

                                    <span>60%</span>

                                </div>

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
                                                <th>Available Online</th>
                                                <th>Available Walk-in</th>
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
                                                    <td>{item.availableOnline}</td>
                                                    <td>{item.availableWalkIn}</td>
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
                                    <p>Review pending item reservations.</p>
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
                                                <th>Purchase Type</th>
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

                                                        {reservation.items.map(
                                                            (item, index) => (

                                                                <div
                                                                    key={index}
                                                                    style={{
                                                                        marginBottom:
                                                                            "6px",
                                                                    }}
                                                                >
                                                                    {item.purchaseType}
                                                                </div>

                                                            )
                                                        )}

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
                                                                onClick={() =>
                                                                    updateStatusToPending(
                                                                        reservation.id
                                                                    )
                                                                }
                                                            >
                                                                Accept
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
                {/* RESERVATIONS PAGE */}
                {/* ========================= */}

                {activePage === "Reservations" && (

                    <section className="go-content">

                        <section className="go-panel inventory-page">

                            <div className="inventory-page-header">

                                <div>
                                    <h2>Reservations</h2>
                                    <p>View and manage item reservations.</p>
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

                            ) : filteredApproved.length === 0 ? (

                                <p className="inventory-message">
                                    No approved reservations found.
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
                                                <th>Purchase Type</th>
                                                <th>Status</th>
                                                <th>Action</th>

                                            </tr>

                                        </thead>

                                        <tbody>

                                            {filteredApproved.map((reservation) => (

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

                                                        {reservation.items.map(
                                                            (item, index) => (

                                                                <div
                                                                    key={index}
                                                                    style={{
                                                                        marginBottom:
                                                                            "6px",
                                                                    }}
                                                                >
                                                                    {item.purchaseType}
                                                                </div>

                                                            )
                                                        )}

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

                                                            {reservation.status?.toLowerCase() ===
                                                                "approved" ? (

                                                                <button
                                                                    onClick={() =>
                                                                        claimReservation(
                                                                            reservation.id
                                                                        )
                                                                    }
                                                                >
                                                                    Complete
                                                                </button>

                                                            ) : reservation.status?.toLowerCase() ===
                                                                "claimed" ? (

                                                                <button disabled>
                                                                    Claimed
                                                                </button>

                                                            ) : (

                                                                <>

                                                                    <button
                                                                        onClick={() =>
                                                                            completeReservation(
                                                                                reservation.id
                                                                            )
                                                                        }
                                                                        disabled={
                                                                            !reservation.claimStubId.trim()
                                                                        }
                                                                    >
                                                                        Approve
                                                                    </button>

                                                                    <button
                                                                        onClick={() => {
                                                                            setSelectedReservationForCancel(
                                                                                reservation
                                                                            );
                                                                            setCancellationReason("");
                                                                            setShowCancelModal(true);
                                                                        }}
                                                                        disabled={
                                                                            !reservation.claimStubId.trim()
                                                                        }
                                                                    >
                                                                        Cancel
                                                                    </button>

                                                                </>
                                                            )}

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
                                                <th>Purchase Type</th>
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

                                                        {reservation.items.map(
                                                            (item, index) => (

                                                                <div
                                                                    key={index}
                                                                    style={{
                                                                        marginBottom:
                                                                            "6px",
                                                                    }}
                                                                >
                                                                    {item.purchaseType}
                                                                </div>

                                                            )
                                                        )}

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
                                    <h2>Report Type</h2>
                                    <p>
                                        Showing:{" "}
                                        <strong>
                                            {reportType === "All"
                                                ? "Combined (Online + Walk-in)"
                                                : reportType}
                                        </strong>
                                    </p>
                                </div>

                                <div
                                    style={{
                                        display: "flex",
                                        gap: "10px",
                                    }}
                                >

                                    {(["All", "Online", "Walk-in"] as const).map(
                                        (type) => (

                                            <button
                                                key={type}
                                                className="inventory-refresh-button"
                                                onClick={() => setReportType(type)}
                                                style={{
                                                    fontWeight:
                                                        reportType === type
                                                            ? 700
                                                            : 400,
                                                    outline:
                                                        reportType === type
                                                            ? "2px solid #4f46e5"
                                                            : "none",
                                                }}
                                            >
                                                {type === "All"
                                                    ? "Combined"
                                                    : type}
                                            </button>

                                        )
                                    )}

                                </div>

                            </div>

                            <div className="inventory-table-container">

                                <table className="inventory-table">

                                    <thead>
                                        <tr>
                                            <th>Type</th>
                                            <th>Claimed Transactions</th>
                                            <th>Items Sold</th>
                                            <th>Total Sales</th>
                                            <th>Average Transaction</th>
                                        </tr>
                                    </thead>

                                    <tbody>

                                        {(["Online", "Walk-in", "All"] as const).map(
                                            (type) => {

                                                const stats = getTypeStats(type);

                                                return (

                                                    <tr key={type}>

                                                        <td>

                                                            <strong>
                                                                {type === "All"
                                                                    ? "Combined"
                                                                    : type}
                                                            </strong>

                                                        </td>

                                                        <td>
                                                            {stats.transactions}
                                                        </td>

                                                        <td>
                                                            {stats.quantity}
                                                        </td>

                                                        <td>

                                                            ₱
                                                            {stats.sales.toLocaleString(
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

                                                            ₱
                                                            {stats.average.toLocaleString(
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

                                                );
                                            }
                                        )}

                                    </tbody>

                                </table>

                            </div>

                        </section>

                        <div className="go-summary">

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

                                <div className="go-card-icon blue">
                                    📦
                                </div>

                                <div>
                                    <p>Items Sold</p>
                                    <h2>{totalItemsSold}</h2>
                                    <span>Successfully claimed</span>
                                </div>

                            </div>

                            <div className="go-summary-card">

                                <div className="go-card-icon purple">
                                    📝
                                </div>

                                <div>
                                    <p>Total Reservations</p>
                                    <h2>{reportAllReservations.length}</h2>
                                    <span>All reservations</span>
                                </div>

                            </div>

                            <div className="go-summary-card">

                                <div className="go-card-icon red">
                                    ⚠
                                </div>

                                <div>
                                    <p>Low Stock</p>
                                    <h2>{lowStockItems.length}</h2>
                                    <span>Needs attention</span>
                                </div>

                            </div>

                        </div>

                        <section className="go-panel">

                            <div className="inventory-page-header">

                                <div>
                                    <h2>Inventory Overview</h2>
                                    <p>
                                        Current stock condition and
                                        availability.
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
                                        <span>All inventory</span>
                                    </div>

                                </div>

                                <div className="go-summary-card">

                                    <div className="go-card-icon green">
                                        ✓
                                    </div>

                                    <div>
                                        <p>Available Stock</p>
                                        <h2>{totalAvailableStock}</h2>
                                        <span>After reservations</span>
                                    </div>

                                </div>

                                <div className="go-summary-card">

                                    <div className="go-card-icon purple">
                                        📝
                                    </div>

                                    <div>
                                        <p>Reserved Stock</p>
                                        <h2>{totalReservedStock}</h2>
                                        <span>Currently reserved</span>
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

                        </section>

                        <section className="go-panel">

                            <div className="inventory-page-header">

                                <div>
                                    <h2>Reservation Status</h2>
                                    <p>
                                        Overview of reservation processing.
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

                                        <tr>
                                            <td>Pending</td>
                                            <td>{reportPending.length}</td>
                                        </tr>

                                        <tr>
                                            <td>Approved</td>
                                            <td>{reportApproved.length}</td>
                                        </tr>

                                        <tr>
                                            <td>Claimed</td>
                                            <td>{reportClaimed.length}</td>
                                        </tr>

                                        <tr>
                                            <td>Cancelled</td>
                                            <td>{reportCancelled.length}</td>
                                        </tr>

                                    </tbody>

                                </table>

                            </div>

                        </section>

                        <section className="go-panel">

                            <div className="inventory-page-header">

                                <div>
                                    <h2>Top Items</h2>
                                    <p>
                                        Most sold items based on completed
                                        reservations.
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
                                                    No sales data yet.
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
                                    <h2>Recent Transactions</h2>
                                    <p>
                                        Recently completed item
                                        reservations.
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
                                            <th>Pickup Date</th>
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
                                                    No completed transactions
                                                    yet.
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

                                                            {getReportItems(
                                                                reservation
                                                            )
                                                                .map(
                                                                    (item) =>
                                                                        `${item.itemName} (${item.quantity})`
                                                                )
                                                                .join(", ")}

                                                        </td>

                                                        <td>

                                                            <strong>

                                                                ₱
                                                                {getReportAmount(
                                                                    reservation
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
                                                            {
                                                                reservation.pickupDate
                                                            }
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
                                        <option value="Unpaid">Unpaid</option>
                                        <option value="Pending">Pending</option>
                                        <option value="Approved">Approved</option>
                                        <option value="Claimed">Claimed</option>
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

                                                                            {" | "}

                                                                            {
                                                                                item.purchaseType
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

                                    <label>Status *</label>

                                    <select
                                        value={newRequest.status}
                                        onChange={(e) =>
                                            setNewRequest((previous) => ({
                                                ...previous,
                                                status: e.target.value,
                                            }))
                                        }
                                        style={{
                                            width: "100%",
                                            padding: "10px",
                                            marginTop: "6px",
                                        }}
                                    >
                                        <option value="Unpaid">Unpaid</option>
                                        <option value="Pending">Pending</option>
                                    </select>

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
                                            "1.5fr 1.5fr 1fr 1fr 0.8fr 1fr auto",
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
                                                    purchaseType: "Online",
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
                                                    {Math.max(
                                                        0,
                                                        Number(
                                                            item.totalStock || 0
                                                        ) -
                                                        Number(
                                                            item.reservedQuantity ||
                                                            0
                                                        )
                                                    )}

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

                                        <label>Purchase Type *</label>

                                        <select
                                            value={newRequestItem.purchaseType}
                                            onChange={(e) =>
                                                setNewRequestItem(
                                                    (previous) => ({
                                                        ...previous,
                                                        purchaseType:
                                                            e.target
                                                                .value as
                                                            | "Online"
                                                            | "Walk-in",
                                                    })
                                                )
                                            }
                                            style={{
                                                width: "100%",
                                                padding: "10px",
                                                marginTop: "6px",
                                            }}
                                        >
                                            <option value="Online">
                                                Online
                                            </option>
                                            <option value="Walk-in">
                                                Walk-in
                                            </option>
                                        </select>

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
                                                        <th>Purchase Type</th>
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
                                                                    {
                                                                        item.purchaseType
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

                            {selectedReservationForCancel.status?.toLowerCase() ===
                                "approved" && (

                                    <p
                                        style={{
                                            color: "#b91c1c",
                                            fontSize: "14px",
                                        }}
                                    >

                                        ⚠ This reservation is already
                                        approved. Cancelling it will
                                        restore the deducted stock.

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
                                <label>Online Stock</label>
                                <input
                                    type="number"
                                    min="0"
                                    value={editStock.onlineStock}
                                    onChange={(e) =>
                                        setEditStock({
                                            ...editStock,
                                            onlineStock: Number(e.target.value),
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
                                <label>Walk-in Stock</label>
                                <input
                                    type="number"
                                    min="0"
                                    value={editStock.walkInStock}
                                    onChange={(e) =>
                                        setEditStock({
                                            ...editStock,
                                            walkInStock: Number(e.target.value),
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

                                <label>Reserved Quantity</label>

                                <input
                                    type="number"
                                    min="0"
                                    value={editStock.reservedQuantity}
                                    onChange={(e) =>
                                        setEditStock({
                                            ...editStock,
                                            reservedQuantity: Number(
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

                                <small
                                    style={{
                                        color: "#71849a",
                                        display: "block",
                                        marginTop: "4px",
                                    }}
                                >

                                    Cannot be greater than Total Stock.

                                </small>

                            </div>

                            <div style={{ marginBottom: "20px" }}>

                                <label>Available (calculated)</label>

                                <input
                                    type="number"
                                    value={Math.max(
                                        0,
                                        editStock.totalStock -
                                        editStock.reservedQuantity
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
