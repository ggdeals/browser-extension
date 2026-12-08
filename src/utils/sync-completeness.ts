// pagesCount counts successful store data pages. totalItems counts entries in the import.
export function completedImport(pagesCount: unknown, totalItems: number) {
    if (typeof pagesCount !== 'number' || !Number.isSafeInteger(pagesCount) || pagesCount < 1
        || !Number.isSafeInteger(totalItems) || totalItems < 0) {
        throw new Error('Unconfirmed import completeness');
    }
    return { complete: true, pagesCount, totalItems };
}
