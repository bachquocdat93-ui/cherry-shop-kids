import type { InvoiceItem } from '../types';

export const generateUniqueId = (): string => {
    return `${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
};

export const getInvoiceItemDisplayNames = (items: readonly InvoiceItem[]): string[] => {
    const nameCounts = new Map<string, number>();
    items.forEach(item => {
        const normalizedName = item.productName.trim().toLowerCase();
        nameCounts.set(normalizedName, (nameCounts.get(normalizedName) || 0) + 1);
    });

    const duplicateIndexes = new Map<string, number>();
    return items.map(item => {
        const normalizedName = item.productName.trim().toLowerCase();
        if ((nameCounts.get(normalizedName) || 0) < 2) return item.productName;

        const index = (duplicateIndexes.get(normalizedName) || 0) + 1;
        duplicateIndexes.set(normalizedName, index);
        return `${item.productName} ${index}`;
    });
};
