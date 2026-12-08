import { completedImport } from '../../utils/sync-completeness';
import { createAccountSync } from '../../utils/sync-account';
import {
    EXTENSION_VERSION,
    PLAYSTATION_SOURCE_ID,
    PLAYSTATION_SIGNIN_URL,
    PLAYSTATION_WISHLIST_SYNC_BUTTON_ID,
    PLAYSTATION_WISHLIST_URL,
    PLAYSTATION_COLLECTION_URL,
    PLAYSTATION_COLLECTION_SYNC_BUTTON_ID
} from '../../utils/sync-constants';
import { PLAYSTATION_SYNC_ERROR_MESSAGES } from '../../utils/sync-error-messages';
import {
    callSwal,
    bindSyncPaginationProgressDescription,
    isElementInSyncingState,
    isSyncCanceledError,
    lockElementSyncClick,
    lookForElement,
    markSourceNewViaPageSyncWidget,
    markSourceQueuedViaPageSyncWidget,
    persistTrimmedAttribute,
    readConfiguredAccountIdFromElement,
    readTrimmedAttribute,
    resetSourceStateViaPageSyncWidget,
    restoreSyncElementSnapshot,
    sendMessageToServer,
    sendRuntimeMessage,
    snapshotSyncElement,
    toErrorMessage,
    unmarkAsNewViaPageSyncWidget,
    unlockElementSyncClick,
    showErrorToast,
    type RuntimeMessageResponse
} from '../../utils/sync-helpers';

type PlayStationWishlistPayload = {
    apolloState?: unknown;
    accountId?: string | null;
    onlineId?: string | null;
};

type PlayStationAccountPayload = {
    accountId?: string | null;
    onlineId?: string | null;
};

type PlayStationAccount = {
    accountId: string;
    username: string;
};

type PlayStationCollectionPayload = {
    accountId?: string | null;
    onlineId?: string | null;
    games?: unknown[];
    pagesCount?: number;
    pageInfo?: {
        isLast?: boolean;
        size?: number;
        totalCount?: number;
        offset?: number;
    } | null;
};

type SyncTarget = 'collection' | 'wishlist';

const MESSAGE_TIMEOUT_MS = 180000;

function isWishlistEntity(value: unknown): boolean {
    if (!value || typeof value !== 'object' || !('__typename' in value)) return false;
    if (value.__typename !== 'Product' && value.__typename !== 'Concept') return false;
    if (!('id' in value) || !value.id) throw new Error('Missing PlayStation wishlist item ID');
    return true;
}

function wishlistItemCount(state: unknown): number {
    if (!state || typeof state !== 'object' || Array.isArray(state)) throw new Error('Invalid PlayStation wishlist cache');
    const root = (state as { ROOT_QUERY?: unknown }).ROOT_QUERY;
    if (!root || typeof root !== 'object' || !('__typename' in root) || root.__typename !== 'Query') {
        throw new Error('Missing PlayStation wishlist query');
    }
    const queries = Object.entries(root).filter(([key]) => key === 'storeWishlistSecure' || key.startsWith('storeWishlistSecure('));
    if (queries.length !== 1 || !Array.isArray(queries[0][1])) throw new Error('Incomplete PlayStation wishlist');
    const [key, entries] = queries[0];
    // Without an account-wide query a filtered or paginated cache cannot prove completeness.
    if (key !== 'storeWishlistSecure' && key !== 'storeWishlistSecure({})') {
        throw new Error('Unconfirmed PlayStation wishlist scope');
    }
    const cache = state as Record<string, unknown>;
    const entities = Object.entries(cache).filter(([, value]) => isWishlistEntity(value));
    const referenced = new Set<string>();
    for (const entry of entries) {
        const pending: unknown[] = [entry];
        const visited = new Set<string>();
        let found = false;
        while (pending.length) {
            const node = pending.pop();
            if (!node || typeof node !== 'object') continue;
            if ('__ref' in node) {
                const ref = node.__ref;
                if (typeof ref !== 'string' || !Object.hasOwn(cache, ref)) throw new Error('Incomplete PlayStation wishlist cache');
                if (visited.has(ref)) continue;
                visited.add(ref);
                if (isWishlistEntity(cache[ref])) {
                    referenced.add(ref);
                    found = true;
                } else {
                    pending.push(cache[ref]);
                }
            } else {
                pending.push(...Object.values(node));
            }
        }
        if (!found) throw new Error('Unresolved PlayStation wishlist item');
    }
    // The importer reads every Product/Concept in the cache. Unrelated or missing
    // entities would make its effective list differ from the actual wishlist.
    if (referenced.size !== entities.length) throw new Error('Inconsistent PlayStation wishlist cache');
    return entities.length;
}

export function readConfiguredUsernameFromElement(element: Element): string {
    return readTrimmedAttribute(element, 'data-username');
}

function persistAccountOnSyncElements(account: PlayStationAccount): void {
    [
        PLAYSTATION_COLLECTION_SYNC_BUTTON_ID,
        PLAYSTATION_WISHLIST_SYNC_BUTTON_ID
    ].forEach((buttonId) => {
        const element = document.getElementById(buttonId);
        if (!element) {
            return;
        }

        persistTrimmedAttribute(element, 'data-username', account.username);
        persistTrimmedAttribute(element, 'data-account-id', account.accountId);
    });
}

function isExtensionContextInvalidatedError(error: unknown): boolean {
    return toErrorMessage(error).includes('Extension context invalidated');
}

function isFetchNetworkError(error: unknown): boolean {
    const errorMessage = toErrorMessage(error);
    return errorMessage.includes('Failed to fetch')
        || errorMessage.includes('NetworkError when attempting to fetch resource');
}

export function isAuthRequiredError(error: unknown): boolean {
    const errorMessage = toErrorMessage(error);
    return isFetchNetworkError(error)
        || errorMessage.includes('PLAYSTATION_AUTH_REQUIRED')
        || errorMessage.includes('script#__NEXT_DATA__ not found');
}

export async function openLoginInBackgroundTab(): Promise<boolean> {
    try {
        const response = await sendRuntimeMessage<RuntimeMessageResponse>({
            type: 'OPEN_URL_IN_NEW_TAB',
            url: PLAYSTATION_SIGNIN_URL,
            active: false
        }, MESSAGE_TIMEOUT_MS);

        if (response?.ok) {
            return true;
        }

        console.warn('[gg.deals-extension] Failed to open PlayStation login in background tab:', response?.error);
    } catch (error) {
        console.warn('[gg.deals-extension] Failed to open PlayStation login in background tab:', error);
    }

    return false;
}

export async function requestAuthRecovery(): Promise<boolean> {
    const isConfirmed = await callSwal({
        html: 'Account not connected or session expired. Log in on PlayStation Store to enable PSN sync.',
        confirmButtonText: 'Open PS Store'
    });

    if (!isConfirmed) {
        return false;
    }

    return openLoginInBackgroundTab();
}

async function postImportDataWithFallback(url: string, payload: unknown): Promise<void> {
    try {
        await sendMessageToServer(url, payload as JSON);
        return;
    } catch (error) {
        if (!isFetchNetworkError(error)) {
            throw error;
        }

        console.warn('[gg.deals-extension] PlayStation direct POST failed, retrying via background POST_IMPORT_DATA');
        const fallbackResponse = await sendRuntimeMessage<RuntimeMessageResponse>({
            type: 'POST_IMPORT_DATA',
            url,
            payload
        }, MESSAGE_TIMEOUT_MS);

        if (!fallbackResponse?.ok) {
            throw new Error(fallbackResponse?.error ?? 'Unknown error while posting PlayStation data via background');
        }
    }
}

async function fetchWishlistData(wishlistUrl = PLAYSTATION_WISHLIST_URL): Promise<PlayStationWishlistPayload> {
    const response = await sendRuntimeMessage<RuntimeMessageResponse>({
        type: 'FETCH_PLAYSTATION_WISHLIST',
        url: wishlistUrl
    }, MESSAGE_TIMEOUT_MS);

    if (!response?.ok) {
        throw new Error(response?.error ?? 'Unknown error while fetching PlayStation wishlist data');
    }

    console.log('[gg.deals-extension] Received response for PlayStation wishlist data:', response);
    const wishlistData = (response.data as PlayStationWishlistPayload | undefined) ?? {};
    console.log('[gg.deals-extension] PlayStation wishlist data:', wishlistData);
    return wishlistData;
}

async function fetchCollectionData(collectionUrl = PLAYSTATION_COLLECTION_URL): Promise<PlayStationCollectionPayload> {
    console.log('[gg.deals-extension] Fetching PlayStation collection data from background with URL:', collectionUrl);
    const response = await sendRuntimeMessage<RuntimeMessageResponse>({
        type: 'FETCH_PLAYSTATION_COLLECTION',
        url: collectionUrl
    }, MESSAGE_TIMEOUT_MS);

    if (!response?.ok) {
        throw new Error(response?.error ?? 'Unknown error while fetching PlayStation collection data');
    }
    console.log('[gg.deals-extension] Received response for PlayStation collection data:', response);
    const collectionData = (response.data as PlayStationCollectionPayload | undefined) ?? {};
    console.log('[gg.deals-extension] PlayStation collection data:', collectionData);
    return collectionData;
}

async function acquireAccountInfo(
    accountUrl: string,
    configuredUsername: string,
    configuredAccountId: string
): Promise<PlayStationAccount> {
    console.log('[gg.deals-extension] Fetching PlayStation account data before library data');
    const response = await sendRuntimeMessage<RuntimeMessageResponse>({
        type: 'FETCH_PLAYSTATION_ACCOUNT',
        url: accountUrl
    }, MESSAGE_TIMEOUT_MS);

    if (!response?.ok) {
        throw new Error(response?.error ?? 'Unknown error while fetching PlayStation account data');
    }

    const accountData = (response.data as PlayStationAccountPayload | undefined) ?? {};
    const accountId = typeof accountData.accountId === 'string' ? accountData.accountId.trim() : '';
    const onlineId = typeof accountData.onlineId === 'string' ? accountData.onlineId.trim() : '';
    const username = onlineId || (configuredAccountId === accountId ? configuredUsername : '');

    if (!accountId) {
        throw new Error('PlayStation account ID is missing in account response');
    }

    if (!username) {
        throw new Error('PlayStation username is missing in account response');
    }

    return { accountId, username };
}

export async function syncCollectionByImportUrl(
    importUrl: string,
    configuredUsername: string,
    collectionUrl = PLAYSTATION_COLLECTION_URL,
    connectUrl: string | null = null,
    configuredAccountId = ''
): Promise<PlayStationAccount> {
    const account = await acquireAccountInfo(collectionUrl, configuredUsername, configuredAccountId);
    const accountSync = createAccountSync({
        serviceName: 'PlayStation',
        account,
        accountLabel: `${account.username} (ID: ${account.accountId})`,
        configuredAccountId,
        connectUrl,
        postData: postImportDataWithFallback
    });
    await accountSync.confirmAccountBeforeLibraryFetch();
    await accountSync.connectAccount();

    const collectionData = await fetchCollectionData(collectionUrl);
    const accountId = typeof collectionData.accountId === 'string' ? collectionData.accountId.trim() : '';
    const onlineId = typeof collectionData.onlineId === 'string' ? collectionData.onlineId.trim() : '';

    if (accountId !== account.accountId) {
        throw new Error('PlayStation account changed during collection sync');
    }

    if (!accountId && onlineId && onlineId !== account.username) {
        throw new Error('PlayStation username changed during collection sync');
    }

    const games = collectionData.games;
    if (!Array.isArray(games)) throw new Error('Invalid PlayStation collection');

    const targetUrl = new URL(importUrl, window.location.origin).toString();
    const importPayload = {
        version: EXTENSION_VERSION,
        accountId: account.accountId,
        username: account.username,
        ...completedImport(collectionData.pagesCount, games.length),
        data: [
            {
                games
            }
        ]
    };
    await accountSync.postImportWithAccountMismatchRecovery(targetUrl, importPayload);
    console.log('[gg.deals-extension] PlayStation collection data sent to server successfully');
    return account;
}

export async function syncWishlistByImportUrl(
    importUrl: string,
    configuredUsername: string,
    wishlistUrl = PLAYSTATION_WISHLIST_URL,
    connectUrl: string | null = null,
    configuredAccountId = ''
): Promise<PlayStationAccount> {
    const account = await acquireAccountInfo(wishlistUrl, configuredUsername, configuredAccountId);
    const accountSync = createAccountSync({
        serviceName: 'PlayStation',
        account,
        accountLabel: `${account.username} (ID: ${account.accountId})`,
        configuredAccountId,
        connectUrl,
        postData: postImportDataWithFallback
    });
    await accountSync.confirmAccountBeforeLibraryFetch();
    await accountSync.connectAccount();

    const wishlistData = await fetchWishlistData(wishlistUrl);
    const accountId = typeof wishlistData.accountId === 'string' ? wishlistData.accountId.trim() : '';
    const onlineId = typeof wishlistData.onlineId === 'string' ? wishlistData.onlineId.trim() : '';

    if (accountId !== account.accountId) {
        throw new Error('PlayStation account changed during wishlist sync');
    }

    if (!accountId && onlineId && onlineId !== account.username) {
        throw new Error('PlayStation username changed during wishlist sync');
    }

    const data = wishlistData.apolloState;
    const targetUrl = new URL(importUrl, window.location.origin).toString();
    const importPayload = {
        version: EXTENSION_VERSION,
        accountId: account.accountId,
        username: account.username,
        ...completedImport(1, wishlistItemCount(data)),
        data
    };
    await accountSync.postImportWithAccountMismatchRecovery(targetUrl, importPayload);
    console.log('[gg.deals-extension] PlayStation wishlist data sent to server successfully');
    return account;
}

function bindSyncButton(element: Element): void {
    console.log('[gg.deals-extension] PlayStation sync button exists:', element.id || '(no id)');
    const importUrl: string | null = element.getAttribute('data-link-to-import');
    const connectUrl: string | null = element.getAttribute('data-connect-url');
    const syncTarget: SyncTarget = element.id === PLAYSTATION_COLLECTION_SYNC_BUTTON_ID ? 'collection' : 'wishlist';
    let configuredUsername = readConfiguredUsernameFromElement(element);
    let configuredAccountId = readConfiguredAccountIdFromElement(element);
    console.log('[gg.deals-extension] PlayStation linkToImport from container:', importUrl);
    console.log('[gg.deals-extension] PlayStation connectUrl from container:', connectUrl);
    console.log('[gg.deals-extension] PlayStation configured accountId:', configuredAccountId || '<missing>');

    const syncLinkElement: Element | null =
        element.matches('a.sync-link') ? element : element.querySelector('a.sync-link');

    if (syncLinkElement) {
        syncLinkElement.remove();
        console.log('[gg.deals-extension] PlayStation sync-link element removed from button');
    } else {
        console.log('[gg.deals-extension] PlayStation no .sync-link found inside button');
    }

    element.addEventListener('click', async (event: Event) => {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();

        if (isElementInSyncingState(element)) {
            console.log('[gg.deals-extension] PlayStation tile is syncing, click ignored');
            return;
        }

        const initialState = snapshotSyncElement(element);
        lockElementSyncClick(element);
        const stopSyncProgress = bindSyncPaginationProgressDescription(element, PLAYSTATION_SOURCE_ID);
        console.log('[gg.deals-extension] PlayStation sync button clicked ...');
        configuredUsername = readConfiguredUsernameFromElement(element);
        configuredAccountId = readConfiguredAccountIdFromElement(element);
        await markSourceNewViaPageSyncWidget(PLAYSTATION_SOURCE_ID);

        try {
            if (syncTarget === 'collection') {
                if (!importUrl) {
                    console.warn('[gg.deals-extension] Missing import URL for PlayStation collection sync');
                    await resetSourceStateViaPageSyncWidget(PLAYSTATION_SOURCE_ID);
                    stopSyncProgress();
                    restoreSyncElementSnapshot(element, initialState);
                    unlockElementSyncClick(element);
                    return;
                }

                const syncedAccount = await syncCollectionByImportUrl(
                    importUrl,
                    configuredUsername,
                    PLAYSTATION_COLLECTION_URL,
                    connectUrl,
                    configuredAccountId
                );
                await markSourceQueuedViaPageSyncWidget(PLAYSTATION_SOURCE_ID);
                persistAccountOnSyncElements(syncedAccount);
                configuredUsername = syncedAccount.username;
                configuredAccountId = syncedAccount.accountId;
                stopSyncProgress();
                unlockElementSyncClick(element);
                return;
            }

            if (!importUrl) {
                console.warn('[gg.deals-extension] Missing import URL for PlayStation wishlist sync');
                await resetSourceStateViaPageSyncWidget(PLAYSTATION_SOURCE_ID);
                stopSyncProgress();
                restoreSyncElementSnapshot(element, initialState);
                unlockElementSyncClick(element);
                return;
            }

            const syncedAccount = await syncWishlistByImportUrl(
                importUrl,
                configuredUsername,
                PLAYSTATION_WISHLIST_URL,
                connectUrl,
                configuredAccountId
            );
            await markSourceQueuedViaPageSyncWidget(PLAYSTATION_SOURCE_ID);
            persistAccountOnSyncElements(syncedAccount);
            configuredUsername = syncedAccount.username;
            configuredAccountId = syncedAccount.accountId;
            stopSyncProgress();
            unlockElementSyncClick(element);
        } catch (error) {
            if (isSyncCanceledError(error)) {
                await unmarkAsNewViaPageSyncWidget(PLAYSTATION_SOURCE_ID);
                stopSyncProgress();
                restoreSyncElementSnapshot(element, initialState);
                unlockElementSyncClick(element);
                return;
            }

            console.log('[gg.deals-extension] Error during PlayStation sync:', error);
            await resetSourceStateViaPageSyncWidget(PLAYSTATION_SOURCE_ID);
            stopSyncProgress();
            restoreSyncElementSnapshot(element, initialState);
            unlockElementSyncClick(element);
            if (isExtensionContextInvalidatedError(error)) {
                console.warn('[gg.deals-extension] Extension updated. Reload page and try again.');
                return;
            }

            if (isAuthRequiredError(error)) {
                await requestAuthRecovery();
                console.warn('[gg.deals-extension] PlayStation auth required. Start the sync again after the background tab loads.');
                return;
            }


            console.error('[gg.deals-extension] PlayStation connecting failed:', error);
            await showErrorToast(PLAYSTATION_SYNC_ERROR_MESSAGES.generic);
        }
    }, { capture: true });
}

export default function PlayStationIntegration(buttonIds?: string[]): void {
    const syncButtonIds = buttonIds ?? [
        PLAYSTATION_WISHLIST_SYNC_BUTTON_ID,
        PLAYSTATION_COLLECTION_SYNC_BUTTON_ID
    ];

    syncButtonIds.forEach((buttonId) => {
        lookForElement(`#${buttonId}`).then((element: Element) => {
            bindSyncButton(element);
        }).catch((error: unknown) => {
            console.warn(`[gg.deals-extension] PlayStation sync button not found: #${buttonId}`, error);
        });
    });
}
