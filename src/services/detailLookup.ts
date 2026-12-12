import { useEffect, useRef, useState } from "react";
import { collection, getDocs, query, where } from "firebase/firestore";

import { db } from "../../firebase";

/*
 * Loads the detail rows (documents of a request, items of a
 * reservation) only for the records a screen shows, instead of
 * live-syncing the whole details collection. Detail rows are written
 * once when a request is submitted, so each parent is loaded once.
 */

export type DetailRow = Record<string, unknown> & { id: string };

/**
 * Detail rows of `collectionName` whose `field` matches one of
 * `parentIds`, grouped by that parent ID.
 */
export function useDetailsFor(
  collectionName: string,
  field: string,
  parentIds: string[]
) {
  const loaded = useRef(new Set<string>());
  const [grouped, setGrouped] = useState<Record<string, DetailRow[]>>({});

  const idsKey = [...new Set(parentIds.filter(Boolean))].sort().join("|");

  useEffect(() => {
    if (!idsKey) return;
    const missing = idsKey.split("|").filter((id) => !loaded.current.has(id));
    if (missing.length === 0) return;
    missing.forEach((id) => loaded.current.add(id));

    const batches: string[][] = [];
    for (let index = 0; index < missing.length; index += 30) {
      batches.push(missing.slice(index, index + 30));
    }

    Promise.all(
      batches.map((batch) =>
        getDocs(query(collection(db, collectionName), where(field, "in", batch)))
      )
    )
      .then((snapshots) => {
        // Only parents not loaded before are fetched, so their rows
        // simply replace the (empty) entries.
        const additions: Record<string, DetailRow[]> = {};
        missing.forEach((id) => {
          additions[id] = [];
        });
        snapshots.forEach((snapshot) =>
          snapshot.docs.forEach((item) => {
            const data = item.data();
            additions[String(data[field] ?? "")]?.push({ id: item.id, ...data });
          })
        );
        setGrouped((current) => ({ ...current, ...additions }));
      })
      .catch((error) => {
        console.error(`Could not load ${collectionName}:`, error);
        // Allow another try the next time the list changes.
        missing.forEach((id) => loaded.current.delete(id));
      });
  }, [collectionName, field, idsKey]);

  return grouped;
}
