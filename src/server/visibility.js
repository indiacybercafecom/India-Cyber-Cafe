/**
 * Catalog visibility helpers (server).
 *
 * RTDB field: `hidden: true` on services/{id}, services/{id}/subservices/{index}
 * and products/{id}. A missing field (or `hidden: false`) means visible.
 * `visible: false` is also honoured for forward compatibility.
 */
export function isCatalogItemHidden(item) {
    if (!item || typeof item !== 'object')
        return false;
    return item.hidden === true || item.hidden === 'true' || item.visible === false;
}
function toArray(value) {
    if (!value)
        return [];
    if (Array.isArray(value))
        return value.filter(Boolean);
    if (typeof value === 'object')
        return Object.values(value).filter(Boolean);
    return [];
}
/** Drops hidden services and hidden subservices of visible services. */
export function filterVisibleServices(services) {
    if (!Array.isArray(services))
        return [];
    return services
        .filter(service => service && !isCatalogItemHidden(service))
        .map((service) => {
        if (!service.subservices)
            return service;
        return { ...service, subservices: toArray(service.subservices).filter(sub => !isCatalogItemHidden(sub)) };
    });
}
export function filterVisibleProducts(products) {
    if (!Array.isArray(products))
        return [];
    return products.filter(product => product && !isCatalogItemHidden(product));
}
