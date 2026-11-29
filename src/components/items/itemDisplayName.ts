const catalogItems = [
  { label: "Female - Top", legacy: /^female\b.*\b(top|blouse|shirt)\b/ },
  { label: "Male - Top", legacy: /^male\b.*\b(top|polo|shirt)\b/ },
  { label: "PE Shirt", legacy: /^pe uniform\b.*\b(shirt|tee)\b/ },
  { label: "Female - Skirt", legacy: /^female\b.*\bskirt\b/ },
  { label: "Male - Slacks", legacy: /^male\b.*\b(slacks|pants|trousers)\b/ },
  { label: "PE Jogging Pants", legacy: /^pe\b.*\b(jogging|pants|joggers)\b/ },
  { label: "Female - Ready to Wear Set", legacy: /^female\b.*\b(ready to wear|rtw)\b/ },
  { label: "Male - Ready to Wear Set", legacy: /^male\b.*\b(ready to wear|rtw)\b/ },
  { label: "PE Set", legacy: /^pe uniform(?:\s*\(?set\)?)?$/ },
  { label: "Female - Fabric Set", legacy: /^female\b.*\b(fabric|cloth)\b/ },
  { label: "Male - Fabric Set", legacy: /^male\b.*\b(fabric|cloth)\b/ },
  { label: "ID Lace", legacy: /^id lace$/ },
];

function getCatalogItemIndex(itemName: string): number {
  const name = itemName.trim().toLowerCase().replace(/\s+/g, " ");
  const legacyName = name.replace(/^university uniform\s*-\s*/, "");

  return catalogItems.findIndex(({ label, legacy }) =>
    name === label.toLowerCase() || legacy.test(legacyName)
  );
}

export function getItemDisplayName(itemName: string): string {
  return catalogItems[getCatalogItemIndex(itemName)]?.label ?? itemName;
}

export function getItemDisplayOrder(itemName: string): number {
  const index = getCatalogItemIndex(itemName);
  return index === -1 ? catalogItems.length : index;
}
