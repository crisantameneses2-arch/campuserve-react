import { useStudentTranslation } from "../../dashboards/StudentDashboard/studentLanguage";

import { useEffect, useMemo, useState } from "react";
import { isRetiredItem } from "../../components/items/retiredItems";
import { getItemDisplayName, getItemDisplayOrder } from "../../components/items/itemDisplayName";
import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  where,
} from "firebase/firestore";

import { db } from "../../../firebase";
import {
  assertFeatureEnabled,
  assertReservationSizeAllowed,
} from "../../services/settings";
import { logActivity } from "../../services/activityLog";
import {
  quantitiesByInventory,
  readStockLevels,
  reserveStock,
  stockFields,
  stockStatus,
} from "../../services/inventoryStock";

import ItemImage from "../../components/items/ItemImage";
import CheckMark from "../../components/CheckMark";
import PaperPlaneAnimation from "../../components/PaperPlaneAnimation/PaperPlaneAnimation";
import { getItemCardTone } from "../../components/items/itemArtKind";

// Kept for compatibility: other screens share a few of its class names.
import "./ItemReservation.css";
import "./ItemReservationTheme.css";

type InventoryItem = {
  id: string;
  itemName: string;
  size: string;

  /** One shared pool: see services/inventoryStock. */
  totalStock: number;
  availableStock: number;
  reservedQuantity: number;

  status: string;

  price?: number;

  /** Optional photo URL (e.g. served from Aiven). */
  imageUrl?: string;
};

type CartItem = {
  inventoryId: string;
  itemName: string;
  size: string;
  quantity: number;
  price: number;
};

/** The logged-in account. Its details go on the reservation, so the student never types them. */
type ReservationAccount = {
  name?: string;
  firstName?: string;
  middleName?: string;
  lastName?: string;
  suffix?: string;
  contactNumber?: string;
  mobileNumber?: string;
  program?: string;
};

type ItemReservationProps = {
  studentId: string;
  account?: ReservationAccount;
  onBack: () => void;
};

type StudentDetails = {
  fullName: string;
  mobileNumber: string;
  program: string;
};

function detailsFromAccount(account?: ReservationAccount | null): StudentDetails {
  const builtName = [account?.firstName, account?.middleName, account?.lastName, account?.suffix]
    .map((part) => String(part || "").trim())
    .filter(Boolean)
    .join(" ");

  return {
    fullName: String(account?.name || "").trim() || builtName,
    mobileNumber: String(account?.contactNumber || account?.mobileNumber || "").trim(),
    program: String(account?.program || "").trim(),
  };
}

const categories = [
  "All",
  "ID Lace",
  "PE Uniform",
  "University Uniform",
  "Others",
];

function getCategory(itemName: string) {
  const name = itemName.toLowerCase();

  if (name.includes("id lace")) {
    return "ID Lace";
  }

  if (name.includes("pe ")) {
    return "PE Uniform";
  }

  if (name.includes("female") || name.includes("male")) {
    return "University Uniform";
  }

  return "Others";
}

export default function ItemReservation({
  studentId,
  account,
  onBack,
}: ItemReservationProps) {
  const { t } = useStudentTranslation();
  // =========================
  // STATE
  // =========================

  const [inventory, setInventory] = useState<InventoryItem[]>([]);

  const [selectedCategory, setSelectedCategory] = useState("All");

  const [selectedItem, setSelectedItem] = useState<string | null>(null);

  const [selectedSize, setSelectedSize] = useState<string | null>(null);

  const [quantity, setQuantity] = useState(1);

  const [cart, setCart] = useState<CartItem[]>([]);

  const [showCheckout, setShowCheckout] = useState(false);

  const [loading, setLoading] = useState(true);

  const [reserving, setReserving] = useState(false);

  // Shown after a reservation is made (like the document request success).
  const [success, setSuccess] = useState<{
    reservationId: string;
    itemCount: number;
    total: number;
  } | null>(null);

  /* Success screen phases (same as the document request):
     1. "plane": a big paper plane in the middle of the screen — the paper
        shows for 1 s, then folds and flies away in 2 s;
     2. "details": "Successfully reserved!" with the reservation details. */
  const [successPhase, setSuccessPhase] = useState<"plane" | "details">("plane");

  useEffect(() => {
    if (success) setSuccessPhase("plane");
  }, [success]);

  // Opening an item, the checkout or the success screen starts at the top
  // of the page, not wherever the item list was scrolled to.
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
  }, [selectedItem, showCheckout, success]);

  // Search
  const [search, setSearch] = useState("");

  // Saved (hearted) items, remembered on this browser for this student
  const favoritesKey = `campuserve:savedItems:${studentId}`;

  const [favorites, setFavorites] = useState<string[]>(() =>
    readSavedItems(favoritesKey)
  );

  useEffect(() => {
    setFavorites(readSavedItems(favoritesKey));
  }, [favoritesKey]);

  function toggleFavorite(itemName: string) {
    setFavorites((current) => {
      const next = current.includes(itemName)
        ? current.filter((name) => name !== itemName)
        : [...current, itemName];

      try {
        window.localStorage.setItem(favoritesKey, JSON.stringify(next));
      } catch {
        // Storage can be unavailable (private mode); saving is optional.
      }

      return next;
    });
  }

  // Student information: taken from the logged-in account, then refreshed
  // from the accounts collection in case the profile changed since login.
  const [studentDetails, setStudentDetails] = useState<StudentDetails>(() =>
    detailsFromAccount(account)
  );

  useEffect(() => {
    setStudentDetails((current) => {
      const fromAccount = detailsFromAccount(account);
      const next = {
        fullName: current.fullName || fromAccount.fullName,
        mobileNumber: current.mobileNumber || fromAccount.mobileNumber,
        program: current.program || fromAccount.program,
      };
      const unchanged =
        next.fullName === current.fullName &&
        next.mobileNumber === current.mobileNumber &&
        next.program === current.program;
      return unchanged ? current : next;
    });
  }, [account]);

  // =========================
  // LOAD STUDENT INFORMATION
  // =========================

  useEffect(() => {
    if (!studentId) return;

    let cancelled = false;

    const fetchStudentDetails = async () => {
      try {
        const snapshot = await getDocs(
          query(collection(db, "accounts"), where("student_id", "==", studentId))
        );

        // Students and alumni both reserve items; prefer those roles if the ID matches several accounts
        const accountDoc =
          snapshot.docs.find((d) =>
            ["student", "alumni"].includes(String(d.data().role || ""))
          ) || snapshot.docs[0];

        if (!accountDoc || cancelled) return;

        const fresh = detailsFromAccount(accountDoc.data() as ReservationAccount);

        // Keep what the session already had for any field the stored account lacks
        setStudentDetails((current) => ({
          fullName: fresh.fullName || current.fullName,
          mobileNumber: fresh.mobileNumber || current.mobileNumber,
          program: fresh.program || current.program,
        }));
      } catch (error) {
        console.error("Error fetching student information:", error);
      }
    };

    fetchStudentDetails();

    return () => {
      cancelled = true;
    };
  }, [studentId]);

  // =========================
  // LOAD INVENTORY
  // =========================

  useEffect(() => {
    const unsubscribe = onSnapshot(
      collection(db, "inventory"),
      (snapshot) => {
        const items: InventoryItem[] = snapshot.docs.map(
          (inventoryDoc) => {
            const data = inventoryDoc.data();

            const levels = readStockLevels(data);

            return {
              id: inventoryDoc.id,
              itemName: String(data.itemName ?? ""),
              size: String(data.size ?? "N/A"),

              ...levels,

              status: stockStatus(levels.availableStock),

              price: Number(data.price ?? 0),

              imageUrl: String(
                data.imageUrl ??
                data.imageURL ??
                data.image ??
                data.photoUrl ??
                ""
              ).trim() || undefined,
            };
          }
        );

        // ROTC items are no longer offered.
        setInventory(items.filter((item) => !isRetiredItem(item.itemName)));
        setLoading(false);
      },
      (error) => {
        console.error("Error loading inventory:", error);
        setLoading(false);
      }
    );

    return () => unsubscribe();
  }, []);

  // =========================
  // FILTER INVENTORY
  // =========================

  const filteredInventory = useMemo(() => {
    if (selectedCategory === "All") {
      return inventory;
    }

    if (selectedCategory === "Saved") {
      return inventory.filter((item) =>
        favorites.includes(item.itemName)
      );
    }

    return inventory.filter(
      (item) => getCategory(item.itemName) === selectedCategory
    );
  }, [inventory, selectedCategory, favorites]);

  // =========================
  // UNIQUE ITEMS
  // =========================

  const reservationItems = useMemo(() => {
    const seen = new Set<string>();

    return filteredInventory.filter((item) => {
      if (seen.has(item.itemName)) {
        return false;
      }

      seen.add(item.itemName);

      return true;
    });
  }, [filteredInventory]);

  // =========================
  // SELECTED ITEM SIZES
  // =========================

  const selectedItemSizes = useMemo(() => {
    if (!selectedItem) {
      return [];
    }

    return inventory.filter(
      (item) => item.itemName === selectedItem
    );
  }, [inventory, selectedItem]);

  // =========================
  // SELECTED INVENTORY
  // =========================

  const selectedInventory = useMemo(() => {
    if (!selectedItem || !selectedSize) {
      return null;
    }

    return (
      inventory.find(
        (item) =>
          item.itemName === selectedItem &&
          item.size === selectedSize
      ) || null
    );
  }, [inventory, selectedItem, selectedSize]);

  // =========================
  // CART TOTAL
  // =========================

  const cartTotal = useMemo(() => {
    return cart.reduce(
      (total, item) => total + item.price * item.quantity,
      0
    );
  }, [cart]);

  // =========================
  // PRODUCT CARDS (one per item name)
  // =========================

  const products = useMemo(() => {
    const term = search.trim().toLowerCase();

    return reservationItems
      .map((item) => {
        const sizes = filteredInventory.filter(
          (stock) => stock.itemName === item.itemName
        );

        const prices = sizes
          .map((stock) => Number(stock.price ?? 0))
          .filter((price) => price > 0);

        return {
          id: item.id,
          itemName: item.itemName,
          displayName: getItemDisplayName(item.itemName),
          displayOrder: getItemDisplayOrder(item.itemName),
          category: getCategory(item.itemName),
          sizeCount: sizes.filter((stock) => stock.size !== "N/A").length,
          minPrice: prices.length ? Math.min(...prices) : 0,
          maxPrice: prices.length ? Math.max(...prices) : 0,
          totalAvailable: sizes.reduce(
            (total, stock) => total + stock.availableStock,
            0
          ),
          imageUrl: sizes.find((stock) => stock.imageUrl)?.imageUrl,
        };
      })
      .filter((product) =>
        term
          ? `${t(product.displayName)} ${product.displayName} ${product.itemName} ${t(product.category)} ${product.category}`
            .toLowerCase()
            .includes(term)
          : true
      )
      .sort((a, b) => a.displayOrder - b.displayOrder);
  }, [reservationItems, filteredInventory, search, t]);

  const sortedSelectedSizes = useMemo(
    () =>
      [...selectedItemSizes].sort(
        (a, b) => sizeRank(a.size) - sizeRank(b.size)
      ),
    [selectedItemSizes]
  );

  const cartCount = cart.reduce(
    (total, item) => total + item.quantity,
    0
  );

  function openItem(itemName: string) {
    const sizes = inventory.filter(
      (stock) => stock.itemName === itemName
    );

    setSelectedItem(itemName);
    setQuantity(1);

    // Items with a single size are pre-selected.
    setSelectedSize(
      sizes.length === 1 && sizes[0].availableStock > 0
        ? sizes[0].size
        : null
    );
  }

  function addSelectedItemToCart() {
    if (!selectedItem || !selectedSize || !selectedInventory) {
      return false;
    }

    const price = selectedInventory.price ?? 0;
    const inventoryId = selectedInventory.id;

    setCart((currentCart) => {
      const existingIndex = currentCart.findIndex(
        (item) => item.inventoryId === inventoryId
      );

      if (existingIndex !== -1) {
        return currentCart.map((item, index) =>
          index === existingIndex
            ? { ...item, quantity: Math.min(5, item.quantity + quantity) }
            : item
        );
      }

      return [
        ...currentCart,
        {
          inventoryId,
          itemName: selectedItem,
          size: selectedSize,
          quantity,
          price,
        },
      ];
    });

    return true;
  }

  function removeFromCart(inventoryId: string) {
    setCart((currentCart) =>
      currentCart.filter((item) => item.inventoryId !== inventoryId)
    );
  }

  function imageFor(itemName: string) {
    return inventory.find(
      (stock) => stock.itemName === itemName && stock.imageUrl
    )?.imageUrl;
  }

  // =========================
  // RESERVE
  // =========================

  const handleReserve = async () => {
    if (reserving) {
      return;
    }

    // Validate student information

    // Validate cart
    if (cart.length === 0) {
      window.alert(t("Your reservation is empty."));
      return;
    }

    try {
      setReserving(true);

      // Stop here if the administrator turned reservations off.
      await assertFeatureEnabled("itemReservations");
      await assertReservationSizeAllowed(
        cart.reduce((total, item) => total + item.quantity, 0)
      );

      // Generate reservation ID
      const reservationId = `IR-${Date.now()}`;

      // Create reservation document reference
      const reservationRef = doc(
        db,
        "itemReservations",
        reservationId
      );

      let verifiedTotalAmount = 0;


      await runTransaction(

        db,
        async (transaction) => {
          // ========================================
          // GET INVENTORY REFERENCES
          // ========================================

          const inventoryRefs = cart.map((item) =>
            doc(db, "inventory", item.inventoryId)
          );


          // ========================================
          // READ INVENTORY DOCUMENTS (all reads before any write)
          // ========================================

          const [existingReservation, ...inventorySnapshots] = await Promise.all([
            transaction.get(reservationRef),
            ...inventoryRefs.map((inventoryRef) =>
              transaction.get(inventoryRef)
            ),
          ]);

          // A repeated submit must not hold the stock twice.
          if (existingReservation.exists()) {
            throw new Error(
              t("This reservation was already submitted.")
            );
          }

          // ========================================
          // CHECK THE SHARED STOCK FOR EVERY ITEM
          // The whole cart is rejected if any item is short.
          // ========================================

          const cartQuantities = quantitiesByInventory(cart);

          for (let i = 0; i < cart.length; i++) {
            const cartItem = cart[i];
            const inventorySnapshot = inventorySnapshots[i];

            if (!inventorySnapshot.exists()) {
              throw new Error(
                t("{item} ({size}) is no longer available.", {
                  item: t(getItemDisplayName(cartItem.itemName)),
                  size: cartItem.size,
                })
              );
            }

            const { availableStock } = readStockLevels(
              inventorySnapshot.data()
            );
            const requested =
              cartQuantities.get(cartItem.inventoryId) || 0;

            if (availableStock < requested) {
              throw new Error(
                t("Not enough stock for {item} ({size}). Available: {count}.", {
                  item: t(getItemDisplayName(cartItem.itemName)),
                  size: cartItem.size,
                  count: availableStock,
                })
              );
            }
          }

          // ========================================
          // VERIFY PRICES FROM FIRESTORE
          // ========================================

          const verifiedItems = cart.map((cartItem, index) => {
            const inventoryData = inventorySnapshots[index].data();

            if (!inventoryData) {
              throw new Error("Inventory data not found.");
            }

            const currentPrice = Number(inventoryData.price);

            if (!Number.isFinite(currentPrice) || currentPrice < 0) {
              throw new Error(
                `Invalid price for ${cartItem.itemName} (${cartItem.size}).`
              );
            }

            return {
              inventoryId: cartItem.inventoryId,
              itemName: cartItem.itemName,
              size: cartItem.size,
              quantity: cartItem.quantity,
              price: currentPrice,
              subtotal: currentPrice * cartItem.quantity,
            };
          });

          verifiedTotalAmount = verifiedItems.reduce(
            (total, item) => total + item.subtotal,
            0
          );

          // ========================================
          // RESERVE INVENTORY IMMEDIATELY
          // availableStock -= qty, reservedQuantity += qty
          // (once per inventory document, even if it appears twice)
          // ========================================

          const reservedIds = new Set<string>();

          for (let i = 0; i < cart.length; i++) {
            const inventoryId = cart[i].inventoryId;

            if (reservedIds.has(inventoryId)) continue;
            reservedIds.add(inventoryId);

            const levels = reserveStock(
              readStockLevels(inventorySnapshots[i].data()),
              cartQuantities.get(inventoryId) || 0,
              `${cart[i].itemName} (${cart[i].size})`
            );

            transaction.update(inventoryRefs[i], stockFields(levels));
          }

          // CREATE RESERVATION
          // Stock has already been reserved above.
          // Nobody reserves it again: Pending → (Cashier) Paid → (General Office) Claimed.
          // Unpaid after 24 hours, it expires and the stock comes back.

          transaction.set(reservationRef, {
            reservationId,

            studentId,

            // Sent automatically from the student's account for the General Office
            fullName: studentDetails.fullName || studentId,

            mobileNumber: studentDetails.mobileNumber,

            program: studentDetails.program,

            items: verifiedItems,

            totalAmount: verifiedTotalAmount,

            status: "Pending",
            stockReserved: true,

            createdAt: serverTimestamp(),
            reservedAt: serverTimestamp(),
          });
        }
      );

      // ========================================
      // SUCCESS
      // ========================================

      // ========================================
      // SUCCESS
      // ========================================

      setSuccess({
        reservationId,
        itemCount: cart.reduce(
          (count, item) => count + item.quantity,
          0
        ),
        total: verifiedTotalAmount,
      });

      // Record the reservation in the activity logs.
      // Logging errors should not undo or misreport a successful reservation.
      try {
        await logActivity(
          {
            id: studentId,
            name: studentDetails.fullName || studentId,
            role: "student",
          },
          "RESERVATION_CREATED",
          `Reserved ${cart.length} item${cart.length === 1 ? "" : "s"
          } (${reservationId}).`,
          {
            totalAmount: verifiedTotalAmount,
          }
        );
      } catch (logError) {
        console.error(
          "Reservation was created, but activity logging failed:",
          logError
        );
      }


      // Clear reservation data
      setCart([]);

      setSelectedItem(null);
      setSelectedSize(null);
      setQuantity(1);

      setShowCheckout(false);
    } catch (error) {
      console.error("Reservation failed:", error);

      if (error instanceof Error) {
        window.alert(t(error.message));
      } else {
        window.alert(
          t("Something went wrong while creating your reservation.")
        );
      }
    } finally {
      setReserving(false);
    }
  };

  // =========================
  // SUCCESS
  // =========================

  if (success) {
    return (
      <div className="irx">
        <section className={`irx-success is-${successPhase}`} aria-live="polite">
          {successPhase === "details" && (
            <div className="irx-success__head">
              <span className="irx-success__mark" aria-hidden="true">
                <svg viewBox="0 0 76 76" fill="none">
                  <circle className="irx-success__halo" cx="38" cy="38" r="35" fill="currentColor" opacity=".12" />
                  <circle className="irx-success__disc" cx="38" cy="38" r="26" fill="currentColor" />
                  <path
                    className="irx-success__tick"
                    d="m27 38.5 7.5 7.5L50 30.5"
                    stroke="#fff"
                    strokeWidth="5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    pathLength={1}
                  />
                </svg>
              </span>

              <span className="irx-success__eyebrow irx-success__in" style={{ animationDelay: "0.3s" }}>
                {t("RESERVATION SUBMITTED")}
              </span>

              <h2 className="irx-success__in" style={{ animationDelay: "0.4s" }}>
                {t("Successfully reserved!")}
              </h2>

              <p className="irx-success__in" style={{ animationDelay: "0.5s" }}>
                {t("Your reservation has been sent to the General Office and the items are set aside for you. Pay at the Cashier within 24 hours, or the reservation expires and the items go back to stock. Once paid, claim your items at the General Office. You can follow its progress from your dashboard.")}
              </p>

            </div>
          )}

          <div className="irx-success__body">
            {successPhase !== "details" && (
              <div className="irx-success__plane">
                <PaperPlaneAnimation
                  size="100%"
                  loop={false}
                  escape
                  holdSeconds={1}
                  foldSeconds={3}
                  onComplete={() => setSuccessPhase("details")}
                  style={{ background: "transparent" }}
                />
                <button
                  type="button"
                  className="irx-success__skip"
                  onClick={() => setSuccessPhase("details")}
                >
                  {t("Skip")}
                </button>
              </div>
            )}

            {successPhase === "details" && (
              <div className="irx-success__rest">
                <div className="irx-success__ref">
                  <span>{t("RESERVATION ID")}</span>
                  <strong>{success.reservationId}</strong>
                </div>

                <dl className="irx-success__details">
                  <div>
                    <dt>{t("Student ID")}</dt>
                    <dd>{studentId}</dd>
                  </div>
                  <div>
                    <dt>{t("Items")}</dt>
                    <dd>
                      {t(success.itemCount === 1 ? "{count} item" : "{count} items", { count: success.itemCount })}
                    </dd>
                  </div>
                  <div>
                    <dt>{t("Total")}</dt>
                    <dd>{formatPrice(success.total)}</dd>
                  </div>
                  <div>
                    <dt>{t("Status")}</dt>
                    <dd>
                      <span className="irx-success__status">{t("Pending")}</span>
                    </dd>
                  </div>
                </dl>

                <div className="irx-success__actions">
                  <button
                    type="button"
                    className="irx-btn irx-btn--primary"
                    onClick={() => setSuccess(null)}
                  >
                    {t("Reserve more items")}
                  </button>
                  <button type="button" className="irx-link-btn" onClick={onBack}>
                    {t("Go to dashboard")}
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>
      </div>
    );
  }

  // =========================
  // LOADING
  // =========================

  if (loading) {
    return (
      <div className="irx">
        <div className="irx-loading" role="status">
          <span className="irx-spinner" />
          {t("Loading available items...")}
        </div>
      </div>
    );
  }

  // =========================
  // CHECKOUT PAGE
  // =========================

  if (showCheckout) {
    return (
      <div className="irx">
        <div className="irx-topline">
          <button
            type="button"
            className="irx-back"
            onClick={() => setShowCheckout(false)}
          >
            <span aria-hidden="true">←</span> {" "}{t("Continue browsing")}
          </button>
        </div>

        <div className="irx-checkout irx-checkout--single">
          {/* ITEMS */}

          <section className="irx-panel" aria-label={t("Reserved items")}>
            <div className="irx-panel__head">
              <h2>{t("Your items")}</h2>

              <button
                type="button"
                className="irx-link-btn"
                onClick={() => {
                  setShowCheckout(false);
                  setSelectedItem(null);
                  setSelectedSize(null);
                  setQuantity(1);
                }}
              >
                {t("+ Add more items")}
              </button>
            </div>

            {cart.length === 0 ? (
              <div className="irx-empty">
                <strong>{t("Your reservation is empty")}</strong>
                <p>{t("Add an item to continue.")}</p>
              </div>
            ) : (
              <div className="irx-lines">
                {cart.map((item, index) => (
                  <div
                    className="irx-line"
                    key={`${item.inventoryId}-${index}`}
                  >
                    <span
                      className={`irx-thumb irx-tone--${getItemCardTone(item.itemName)}`}
                    >
                      <ItemImage
                        itemName={item.itemName}
                        imageUrl={imageFor(item.itemName)}
                      />
                    </span>

                    <div className="irx-line__copy">
                      <strong>{t(getItemDisplayName(item.itemName))}</strong>
                      <small>
                        {item.size !== "N/A"
                          ? `${t("Size")} ${sizeLabel(item.size)} · `
                          : ""}
                        {item.quantity} ×{" "}
                        {formatPrice(item.price)}
                      </small>
                    </div>

                    <span className="irx-line__price">
                      {formatPrice(item.price * item.quantity)}
                    </span>

                    <button
                      type="button"
                      className="irx-icon-btn"
                      onClick={() => removeFromCart(item.inventoryId)}
                      aria-label={t("Remove {item}", { item: t(getItemDisplayName(item.itemName)) })}
                      title={t("Remove")}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="irx-total">
              <span>
                {t("Total")}
                {cartCount > 0 && (
                  <small>
                    {" "}
                    · {cartCount} {" "}{t("item")}{cartCount === 1 ? "" : "s"}
                  </small>
                )}
              </span>
              <strong>{formatPrice(cartTotal)}</strong>
            </div>

            <button
              type="button"
              className="irx-btn irx-btn--primary irx-btn--block irx-checkout__reserve"
              onClick={handleReserve}
              disabled={reserving || cart.length === 0}
            >
              {reserving ? t("Reserving...") : t("Reserve Now")}
            </button>
          </section>
        </div>
      </div>
    );
  }

  // =========================
  // ITEM DETAIL (SIZE SELECTION)
  // =========================

  if (selectedItem) {
    const category = getCategory(selectedItem);
    const tone = getItemCardTone(selectedItem);
    const hasRealSizes = sortedSelectedSizes.some(
      (item) => item.size !== "N/A"
    );

    const prices = sortedSelectedSizes
      .map((item) => Number(item.price ?? 0))
      .filter((price) => price > 0);

    const displayPrice = selectedInventory
      ? formatPrice(selectedInventory.price ?? 0)
      : prices.length === 0
        ? formatPrice(0)
        : formatPrice(Math.min(...prices)); // lowest size price until a size is chosen

    const maxQuantity = selectedInventory
      ? Math.min(5, selectedInventory.availableStock)
      : 0;

    const totalAvailable = sortedSelectedSizes.reduce(
      (total, item) => total + item.availableStock,
      0
    );

    return (
      <div className="irx irx--item-view">
        <div className="irx-topline">
          <button
            type="button"
            className="irx-back"
            onClick={() => {
              setSelectedItem(null);
              setSelectedSize(null);
              setQuantity(1);
            }}
          >
            <span aria-hidden="true">←</span> {" "}{t("All items")}
          </button>
        </div>

        <div className="irx-detail">
          {/* IMAGE */}

          <div className={`irx-hero irx-tone--${tone}`}>
            {totalAvailable > 0 && totalAvailable <= 5 && (
              <span className="irx-ribbon irx-ribbon--tall">{t("Few left")}</span>
            )}

            {totalAvailable === 0 && (
              <span className="irx-ribbon irx-ribbon--tall irx-ribbon--muted">
                {t("Sold out")}
              </span>
            )}

            <ItemImage
              className="irx-hero__image"
              itemName={selectedItem}
              imageUrl={imageFor(selectedItem)}
            />
          </div>

          {/* INFO */}

          <div className="irx-info">
            <div className="irx-info__title">
              <div>
                <h1>{t(getItemDisplayName(selectedItem))}</h1>
                <span>{t(category)}</span>
              </div>

              <strong className="irx-price">{displayPrice}</strong>
            </div>

            <div className="irx-block">
              <h3>{hasRealSizes ? t("Size") : t("Availability")}</h3>

              {hasRealSizes ? (
                <div
                  className="irx-sizes"
                  role="radiogroup"
                  aria-label={t("Choose a size")}
                >
                  {sortedSelectedSizes.map((item) => {
                    const soldOut = item.availableStock <= 0;
                    const active = selectedSize === item.size;

                    return (
                      <button
                        type="button"
                        key={item.id}
                        role="radio"
                        aria-checked={active}
                        className={`irx-size ${active ? "is-active" : ""}`}
                        disabled={soldOut}
                        onClick={() => {
                          setSelectedSize(item.size);
                          setQuantity(1);
                        }}
                        title={
                          soldOut
                            ? t("Out of stock")
                            : `${t("{count} left", { count: item.availableStock })} · ${formatPrice(item.price ?? 0)}`
                        }
                      >
                        {item.size === "N/A" ? t("One") : sizeLabel(item.size)}
                      </button>
                    );
                  })}
                </div>
              ) : null}

              <p className="irx-stock">
                {selectedInventory
                  ? selectedInventory.availableStock > 0
                    ? t("{count} left", { count: selectedInventory.availableStock })
                    : t("Out of stock")
                  : totalAvailable > 0
                    ? t("Choose a size to see how many are left.")
                    : t("This item is currently out of stock.")}
              </p>
            </div>

            {selectedInventory && maxQuantity > 0 && (
              <div className="irx-block">
                <h3>{t("Quantity")}</h3>

                <div className="irx-qty-row">
                  <div className="irx-qty">
                    <button
                      type="button"
                      disabled={quantity <= 1}
                      onClick={() =>
                        setQuantity(Math.max(1, quantity - 1))
                      }
                      aria-label={t("Decrease quantity")}
                    >
                      −
                    </button>

                    <span aria-live="polite">{quantity}</span>

                    <button
                      type="button"
                      disabled={quantity >= maxQuantity}
                      onClick={() =>
                        setQuantity(
                          Math.min(maxQuantity, quantity + 1)
                        )
                      }
                      aria-label={t("Increase quantity")}
                    >
                      +
                    </button>
                  </div>

                  <small>{t("Max")}{" "} {maxQuantity} {" "}{t("per item")}</small>
                </div>
              </div>
            )}

            <div className="irx-actions">
              <button
                type="button"
                className="irx-btn irx-btn--cart irx-btn--grow"
                disabled={!selectedInventory || maxQuantity <= 0}
                onClick={addSelectedItemToCart}
              >
                {!selectedInventory && hasRealSizes
                  ? t("Choose a size")
                  : (
                    <>
                      <CartIcon />
                      {t("Add to cart")}
                    </>
                  )}
              </button>

              <button
                type="button"
                className="irx-btn irx-btn--primary irx-btn--grow"
                disabled={!selectedInventory || maxQuantity <= 0}
                onClick={() => {
                  if (addSelectedItemToCart()) {
                    setSelectedItem(null);
                    setSelectedSize(null);
                    setQuantity(1);
                    setShowCheckout(true);
                  }
                }}
              >
                {!selectedInventory && hasRealSizes
                  ? t("Choose a size")
                  : t("Reserve Now")}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // =========================
  // MAIN RESERVATION PAGE
  // =========================

  return (
    <div className="irx">
      {/* SEARCH */}

      <div className="irx-search-row">
        <label className="irx-search">
          <span className="irx-visually-hidden">{t("Search items")}</span>
          <SearchIcon />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t("Search items")}
          />
        </label>

        {/* How reserving works (shown once here instead of on every item). */}
        <div className="irx-search-note" role="note">
          <span className="irx-search-note__mark" aria-hidden="true">
            !
          </span>
          <p>
            <strong>{t("Payment Period: 24 Hours")}</strong>
            {t("Pay at the Cashier within 24 hours of reserving, or the reservation expires and the items go back to stock. Once paid, claim your items at the General Office.")}
          </p>
        </div>
      </div>

      {/* FILTERS */}

      <div className="irx-chips" role="tablist" aria-label={t("Categories")}>
        {categories.map((category) => (
          <button
            key={category}
            type="button"
            role="tab"
            aria-selected={selectedCategory === category}
            className={`irx-chip ${selectedCategory === category ? "is-active" : ""}`}
            onClick={() => setSelectedCategory(category)}
          >
            {selectedCategory === category && (
              <CheckMark size="1.1em" className="irx-chip__check" />
            )}
            {t(category)}
          </button>
        ))}

        {(favorites.length > 0 || selectedCategory === "Saved") && (
          <button
            type="button"
            role="tab"
            aria-selected={selectedCategory === "Saved"}
            className={`irx-chip irx-chip--saved ${selectedCategory === "Saved" ? "is-active" : ""}`}
            onClick={() => setSelectedCategory("Saved")}
          >
            <HeartIcon filled size={14} />
            {t("Saved (")}{favorites.length})
          </button>
        )}

      </div>

      {/* ITEMS */}

      {products.length === 0 ? (
        <div className="irx-empty irx-empty--page">
          <strong>{t("No items found")}</strong>
          <p>
            {selectedCategory === "Saved" && !search
              ? t("Tap the heart on an item to save it here.")
              : search
                ? t("Try another search.")
                : t("No items are available in this category.")}
          </p>
        </div>
      ) : (
        <div className="irx-grid">
          {products.map((product) => {
            const tone = getItemCardTone(product.itemName);
            const saved = favorites.includes(product.itemName);

            return (
              <article
                key={product.id}
                className={`irx-card irx-tone--${tone}`}
              >
                <button
                  type="button"
                  className={`irx-heart ${saved ? "is-on" : ""}`}
                  onClick={() => toggleFavorite(product.itemName)}
                  aria-pressed={saved}
                  aria-label={
                    saved
                      ? t("Remove {item} from saved items", { item: t(product.displayName) })
                      : t("Save {item}", { item: t(product.displayName) })
                  }
                >
                  <HeartIcon filled={saved} />
                </button>

                <span className="irx-card__media" aria-hidden="true">
                  <ItemImage
                    className="irx-card__image"
                    itemName={product.itemName}
                    imageUrl={product.imageUrl}
                  />
                </span>

                <span className="irx-card__body">
                  {product.totalAvailable === 0 ? (
                    <span className="irx-badge irx-badge--muted">
                      {t("Sold out")}
                    </span>
                  ) : product.totalAvailable <= 5 ? (
                    <span className="irx-badge">{t("Few left")}</span>
                  ) : null}

                  {/* This button covers the whole card (see CSS). */}
                  <button
                    type="button"
                    className="irx-card__open"
                    onClick={() => openItem(product.itemName)}
                    title={t(product.displayName)}
                    aria-label={t(product.displayName)}
                  >
                    {t(getCardTitle(product.itemName).title)}
                  </button>

                  <small>
                    {t(getCardTitle(product.itemName).detail ?? product.category)}
                    {" · "}
                    {product.sizeCount > 1
                      ? t("{count} sizes", { count: product.sizeCount })
                      : product.sizeCount === 1
                        ? t("1 size")
                        : t("One size")}
                  </small>

                  <span className="irx-card__price">
                    {formatPrice(product.minPrice)}
                  </span>
                </span>

                <span className="irx-card__plus" aria-hidden="true">
                  +
                </span>
              </article>
            );
          })}
        </div>
      )}

      {/* RESERVATION BAR */}

      {cart.length > 0 && (
        <div className="irx-cartbar" role="region" aria-label={t("Your reservation")}>
          <span className="irx-cartbar__icon" aria-hidden="true">
            <CartIcon />
          </span>

          <span className="irx-cartbar__copy">
            <strong>
              {t(cartCount === 1 ? "{count} item reserved" : "{count} items reserved", { count: cartCount })}
            </strong>
            <small>{formatPrice(cartTotal)}</small>
          </span>

          <button
            type="button"
            className="irx-btn irx-btn--light"
            onClick={() => setShowCheckout(true)}
          >
            {t("Review")}{" "} <span aria-hidden="true">→</span>
          </button>
        </div>
      )}
    </div>
  );
}

/* =========================
   HELPERS
========================= */

function formatPrice(amount: number) {
  return `₱${Number(amount || 0).toLocaleString("en-PH", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })}`;
}

const SIZE_ORDER = [
  "XXS",
  "XS",
  "S",
  "M",
  "L",
  "XL",
  "XXL",
  "2XL",
  "XXXL",
  "3XL",
  "4XL",
  "5XL",
];

/** "Small" / "medium" / "Extra Large" / "2XL" … → S, M, L, XL, XXL … */
const SIZE_NAMES: Record<string, string> = {
  "EXTRA SMALL": "XS",
  SMALL: "S",
  MEDIUM: "M",
  LARGE: "L",
  "EXTRA LARGE": "XL",
  "X-LARGE": "XL",
  "XX-LARGE": "XXL",
  "EXTRA EXTRA LARGE": "XXL",
  "2XL": "XXL",
  "3XL": "XXXL",
};

function sizeLabel(size: string) {
  const upper = size.trim().toUpperCase().replace(/\s+/g, " ");
  return SIZE_NAMES[upper] ?? upper;
}

function sizeRank(size: string) {
  const upper = sizeLabel(size);
  const index = SIZE_ORDER.indexOf(upper);

  if (index !== -1) return index;

  const number = parseFloat(upper);

  if (!Number.isNaN(number)) return 100 + number;

  return 1000;
}

/**
 * Shorter card titles for long catalog names, e.g.
 *   "University Uniform - Female (Ready to Wear) (skirt only)"
 *     → title "Female · Skirt only", detail "University Uniform · Ready to wear"
 *   "PE Uniform (jogging pants only)"
 *     → title "Jogging pants only", detail "PE Uniform"
 * The full name is still shown on the item page.
 */
function getCardTitle(itemName: string): {
  title: string;
  detail?: string;
} {
  const displayName = getItemDisplayName(itemName);
  if (displayName !== itemName) return { title: displayName };

  const capitalize = (text: string) =>
    text.charAt(0).toUpperCase() + text.slice(1);

  const uniform = itemName.match(/^\s*university uniform\s*-\s*(.+)$/i);

  if (uniform) {
    let rest = uniform[1];
    const readyToWear = /\(\s*ready to wear\s*\)/i.test(rest);

    rest = rest.replace(/\(\s*ready to wear\s*\)/i, " ");

    const parts = rest
      .split(/[()]/)
      .map((part) => part.replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .map(capitalize);

    return {
      title: parts.join(" · "),
      detail: `University Uniform${readyToWear ? " · Ready to wear" : ""}`,
    };
  }

  const pe = itemName.match(/^\s*(pe uniform)\s*\((.+)\)\s*$/i);

  if (pe) {
    return { title: capitalize(pe[2].trim()), detail: "PE Uniform" };
  }

  return { title: itemName };
}

function readSavedItems(key: string): string[] {
  try {
    const raw = window.localStorage.getItem(key);
    const parsed: unknown = raw ? JSON.parse(raw) : [];

    return Array.isArray(parsed)
      ? parsed.filter((value): value is string => typeof value === "string")
      : [];
  } catch {
    return [];
  }
}

function HeartIcon({
  filled = false,
  size = 18,
}: {
  filled?: boolean;
  size?: number;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 20s-7.5-4.4-7.5-10A4.3 4.3 0 0 1 12 7.4 4.3 4.3 0 0 1 19.5 10c0 5.6-7.5 10-7.5 10Z" />
    </svg>
  );
}

function CartIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 4h2.2l2.1 10.2a2 2 0 0 0 2 1.6h7.6a2 2 0 0 0 2-1.5L20.5 8H6.1" />
      <circle cx="10" cy="20" r="1.4" />
      <circle cx="17" cy="20" r="1.4" />
    </svg>
  );
}

function SearchIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4 4" />
    </svg>
  );
}

