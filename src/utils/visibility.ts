/**
 * Catalog visibility helpers (server).
 *
 * RTDB field: `hidden: true` on services/{id}, services/{id}/subservices/{index}
 * and products/{id}. A missing field (or `hidden: false`) means visible.
 * `visible: false` is also honoured for forward compatibility.
 */
export function isCatalogItemHidden(item: any): boolean {
  if (!item || typeof item !== 'object') return false;
  return item.hidden === true || item.hidden === 'true' || item.visible === false;
}

function toArray(value: any): any[] {
  if (!value) return [];
  if (Array.isArray(value)) return value.filter(Boolean);
  if (typeof value === 'object') return Object.values(value).filter(Boolean);
  return [];
}

/** Drops hidden services and hidden subservices of visible services. */
export function filterVisibleServices<T = any>(services: T[] | null | undefined): T[] {
  if (!Array.isArray(services)) return [];
  return services
    .filter(service => service && !isCatalogItemHidden(service))
    .map((service: any) => {
      if (!service.subservices) return service;
      return { ...service, subservices: toArray(service.subservices).filter(sub => !isCatalogItemHidden(sub)) };
    });
}

export function filterVisibleProducts<T = any>(products: T[] | null | undefined): T[] {
  if (!Array.isArray(products)) return [];
  return products.filter(product => product && !isCatalogItemHidden(product));
}
