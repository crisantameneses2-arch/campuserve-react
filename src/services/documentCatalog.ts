import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  serverTimestamp,
  setDoc,
  writeBatch,
} from "firebase/firestore";
import { db } from "../../firebase";
import { DOCUMENTS, type DocumentDefinition } from "../constants/documents";

export type DocumentCatalogItem = DocumentDefinition;

const catalogCollection = () => collection(db, "document_catalog");

function mergeCatalog(snapshotDocs: { id: string; data: () => Record<string, unknown> }[]) {
  const stored = new Map(snapshotDocs.map((item) => [item.id, item.data()]));
  return DOCUMENTS.map((defaults) => {
    const data = stored.get(defaults.id) || {};
    const priceValue = data.price;
    const price = priceValue === null ? null : Number.isFinite(Number(priceValue)) ? Number(priceValue) : defaults.price;
    return {
      ...defaults,
      price,
    };
  });
}

export function subscribeToDocumentCatalog(
  callback: (documents: DocumentCatalogItem[]) => void,
  onError?: (error: Error) => void,
) {
  return onSnapshot(catalogCollection(), (snapshot) => callback(mergeCatalog(snapshot.docs)), onError);
}

export async function ensureDocumentCatalog() {
  const snapshot = await getDocs(catalogCollection());
  const existing = new Map(snapshot.docs.map((item) => [item.id, item.data()]));
  const batch = writeBatch(db);
  let writes = 0;
  DOCUMENTS.forEach((document) => {
    const prior = existing.get(document.id);
    const needsCanonicalLimits = !prior
      || prior.name !== document.name
      || prior.maxPerTransaction !== document.maxPerTransaction
      || prior.maxPer7Days !== document.maxPer7Days
      || prior.maxPer30Days !== document.maxPer30Days
      || !Object.prototype.hasOwnProperty.call(prior, "price");
    if (!needsCanonicalLimits) return;
    const price = prior?.price === null ? null : Number.isFinite(Number(prior?.price)) ? Number(prior?.price) : document.price;
    batch.set(doc(db, "document_catalog", document.id), {
      ...document,
      price,
      updatedAt: serverTimestamp(),
      updatedBy: prior?.updatedBy || "system:document-catalog-defaults",
      ...(prior?.updatedByName ? { updatedByName: prior.updatedByName } : {}),
    }, { merge: true });
    writes += 1;
  });
  if (writes > 0) await batch.commit();
}

export async function saveDocumentPrice(documentId: string, price: number | null, actor: { id: string; name: string }) {
  const document = DOCUMENTS.find((item) => item.id === documentId);
  if (!document) throw new Error("Choose a document from the catalog.");
  if (price !== null && (!Number.isFinite(price) || price < 0)) throw new Error("Enter a valid price of zero or more.");
  if (price === null && documentId !== "others") throw new Error("A price is required for this document.");
  await setDoc(doc(db, "document_catalog", documentId), {
    id: document.id,
    name: document.name,
    maxPerTransaction: document.maxPerTransaction,
    maxPer7Days: document.maxPer7Days,
    maxPer30Days: document.maxPer30Days,
    price,
    updatedAt: serverTimestamp(),
    updatedBy: actor.id,
    updatedByName: actor.name,
  }, { merge: true });
}
