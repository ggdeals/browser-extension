import { completedImport } from '../../utils/sync-completeness';
import { createAccountSync } from '../../utils/sync-account';
import {
    EXTENSION_VERSION,
    STEAM_COLLECTION_SYNC_BUTTON_ID,
    STEAM_HOME_URL,
    STEAM_IGNORELIST_BUTTON_ID,
    STEAM_NOT_LOGGED_IN_MESSAGE,
    STEAM_SOURCE_ID,
    STEAM_WARMUP_WAIT_MS,
    STEAM_WISHLIST_BUTTON_ID
} from '../../utils/sync-constants';
import { STEAM_SYNC_ERROR_MESSAGES } from '../../utils/sync-error-messages';
import {
    callSwal,
    isElementInSyncingState,
    isSyncCanceledError,
    lockElementSyncClick,
    lookForElement,
    markSourceNewViaPageSyncWidget,
    markSourceQueuedViaPageSyncWidget,
    persistTrimmedAttribute,
    readConfiguredAccountIdFromElement,
    readServerErrorCode,
    resetSourceStateViaPageSyncWidget,
    restoreSyncElementSnapshot,
    sendMessageToServer,
    snapshotSyncElement,
    toErrorMessage,
    unmarkAsNewViaPageSyncWidget,
    unlockElementSyncClick,
    showErrorToast,
    showWarningToast,
    type RuntimeMessageResponse
} from '../../utils/sync-helpers';
import browser from 'webextension-polyfill';

type SteamAccountNamePayload = {
    account_name?: string;
    steamid?: string;
};

type SteamAccountInfo = {
    username: string;
    accountId: string;
};

type SyncTarget = 'collection' | 'ignorelist' | 'wishlist';

const EMPTY_IGNORE_LIST_SERVER_ERROR_CODE = 3;

export const STEAM_IGNORELIST_FALLBACK_BUTTON_IDS: string[] = [
    STEAM_IGNORELIST_BUTTON_ID
];

export const STEAM_WISHLIST_FALLBACK_BUTTON_IDS: string[] = [
    STEAM_WISHLIST_BUTTON_ID
];

function removeZeroSteamIds(value: unknown): unknown {
    if (Array.isArray(value)) return value.filter(id => id !== 0);
    if (value && typeof value === 'object') {
        return Object.fromEntries(Object.entries(value).filter(([id]) => id !== '0'));
    }
    return value;
}

function countSteamIds(value: unknown, keyed = false): number {
    if (Array.isArray(value) && value.every(id => Number.isSafeInteger(id) && id > 0)) return value.length;
    if (keyed && value && typeof value === 'object' && !Array.isArray(value)) {
        const keys = Object.keys(value);
        if (keys.every(key => /^[1-9]\d*$/.test(key))) return keys.length;
    }
    throw new Error('Invalid Steam list data');
}

async function fetchAccountInfo(): Promise<SteamAccountInfo> {
    const response = await browser.runtime.sendMessage({ type: 'FETCH_STEAM_ACCOUNT_NAME' }) as RuntimeMessageResponse;
    if (!response?.ok) {
        throw new Error(response?.error ?? 'Unknown error while fetching Steam account name');
    }

    const payload = response.data as SteamAccountNamePayload;
    const username = typeof payload?.account_name === 'string' ? payload.account_name.trim() : '';
    const accountId = typeof payload?.steamid === 'string' ? payload.steamid.trim() : '';
    if (!username) {
        throw new Error('Steam account name is missing in background response');
    }
    if (!accountId) {
        throw new Error('Steam account ID is missing in background response');
    }

    return { username, accountId };
}

function isSteamAccountNameMissingError(error: unknown): boolean {
    const errorMessage = toErrorMessage(error);
    return errorMessage.includes('Could not extract Steam account info from application_config[data-userinfo]')
        || errorMessage.includes('Steam account name is missing in background response')
        || errorMessage.includes('Steam account ID is missing in background response');
}

function wait(ms: number): Promise<void> {
    return new Promise((resolve) => {
        window.setTimeout(resolve, ms);
    });
}

export async function openLoginTab(): Promise<boolean> {
    const response = await browser.runtime.sendMessage({
        type: 'OPEN_URL_IN_NEW_TAB',
        url: STEAM_HOME_URL + 'login/',
        active: true
    }) as RuntimeMessageResponse;

    if (response?.ok) {
        return true;
    }

    console.warn('[gg.deals-extension] Failed to open Steam page in a tab:', response?.error);
    return false;
}

export async function requestAuthRecovery(): Promise<boolean> {
    const isConfirmed = await callSwal({
        html: 'Account not connected or session expired. Open Steam Store in the background to enable Steam sync.',
        confirmButtonText: 'Open Steam'
    });

    if (!isConfirmed) {
        return false;
    }

    return openLoginTab();
}

async function acquireAccountInfo(): Promise<SteamAccountInfo> {
    try {
        return await fetchAccountInfo();
    } catch (error) {
        if (!isSteamAccountNameMissingError(error)) {
            throw error;
        }

        console.warn('[gg.deals-extension] Steam account name not found on first attempt, opening Steam home in background and retrying');
        const didOpenSteam = await requestAuthRecovery();
        if (!didOpenSteam) {
            throw new Error('Sync canceled: account not confirmed');
        }

        await wait(STEAM_WARMUP_WAIT_MS);

        try {
            return await fetchAccountInfo();
        } catch (retryError) {
            if (!isSteamAccountNameMissingError(retryError)) {
                throw retryError;
            }

            throw new Error(STEAM_NOT_LOGGED_IN_MESSAGE);
        }
    }
}

async function fetchLibraryData(target: SyncTarget, accountId: string) {
    const response = await browser.runtime.sendMessage({ type: 'FETCH_STEAM_USERDATA' }) as RuntimeMessageResponse;
    if (!response?.ok) {
        throw new Error(response?.error ?? 'Unknown error while fetching Steam JSON');
    }

    const rawData = response.data as Record<string, unknown> | null;
    if (!rawData || typeof rawData !== 'object' || Array.isArray(rawData) || 'error' in rawData || rawData.success === false) {
        throw new Error('Invalid Steam userdata');
    }
    const data = { ...rawData };
    for (const field of ['rgOwnedApps', 'rgOwnedPackages', 'rgWishlist', 'rgIgnoredApps', 'rgIgnoredPackages']) {
        data[field] = removeZeroSteamIds(data[field]);
    }
    const counts = {
        collection: countSteamIds(data.rgOwnedApps) + countSteamIds(data.rgOwnedPackages),
        wishlist: countSteamIds(data.rgWishlist),
        ignorelist: countSteamIds(data.rgIgnoredApps, true) + countSteamIds(data.rgIgnoredPackages, true)
    };
    if (counts[target] === 0) {
        // Empty lists are valid. Verify the same account is still signed in after
        // the cookie-based request, even when every list is empty.
        const account = await fetchAccountInfo();
        if (account.accountId !== accountId) throw new Error('Steam account changed during sync');
    }
    return { data, ...completedImport(1, counts[target]) };
}

async function syncLibraryByImportUrl(
    importUrl: string,
    configuredAccountId: string,
    target: SyncTarget,
    connectUrl: string | null = null
): Promise<SteamAccountInfo> {
    const account = await acquireAccountInfo();
    const accountSync = createAccountSync({
        serviceName: 'Steam',
        account,
        accountLabel: `${account.username} (ID: ${account.accountId})`,
        configuredAccountId,
        connectUrl,
        postData: async (url, payload) => { await sendMessageToServer(url, payload as JSON); }
    });
    await accountSync.confirmAccountBeforeLibraryFetch();

    const libraryData = await fetchLibraryData(target, account.accountId);
    // Steam's connect endpoint also receives library data, so connect after fetching,
    // but always confirm the account before fetching, just like the other providers.
    await accountSync.connectAccount(libraryData.data);
    await accountSync.postImportWithAccountMismatchRecovery(importUrl, {
        version: EXTENSION_VERSION,
        ...libraryData,
        ...account
    });

    return account;
}

export async function syncCollectionByImportUrl(
    importUrl: string,
    configuredAccountId: string,
    connectUrl: string | null = null
): Promise<SteamAccountInfo> {
    return syncLibraryByImportUrl(importUrl, configuredAccountId, 'collection', connectUrl);
}

export async function syncIgnorelistByImportUrl(
    importUrl: string,
    configuredAccountId: string,
    connectUrl: string | null = null
): Promise<SteamAccountInfo> {
    // Ignorelist expects the same payload as Steam collection sync.
    return syncLibraryByImportUrl(importUrl, configuredAccountId, 'ignorelist', connectUrl);
}

export async function syncWishlistByImportUrl(
    importUrl: string,
    configuredAccountId: string,
    connectUrl: string | null = null
): Promise<SteamAccountInfo> {
    // Wishlist expects the same payload as Steam collection sync.
    return syncLibraryByImportUrl(importUrl, configuredAccountId, 'wishlist', connectUrl);
}

function bindSyncButton(element: Element, syncTarget: SyncTarget): void {
    console.log('[gg.deals-extension] button exists');

    const importUrl: string | null = element.getAttribute('data-link-to-import');
    const connectUrl: string | null = element.getAttribute('data-connect-url');
    console.log('[gg.deals-extension] linkToImport from container:', importUrl);
    console.log('[gg.deals-extension] connectUrl from container:', connectUrl);

    const syncLinkElement: Element | null =
        element.matches('a.sync-link') ? element : element.querySelector('a.sync-link');

    if (syncLinkElement) {
        syncLinkElement.remove();
        console.log('[gg.deals-extension] Steam sync-link element removed from button');
    } else {
        console.log('[gg.deals-extension] Steam no .sync-link found inside button');
    }

    element.addEventListener('click', async (event: Event) => {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();

        if (isElementInSyncingState(element)) {
            console.log('[gg.deals-extension] Steam tile is syncing, click ignored');
            return;
        }

        const initialState = snapshotSyncElement(element);
        lockElementSyncClick(element);
        console.log('[gg.deals-extension] button clicked');
        console.log('[gg.deals-extension] linkToImport value:', importUrl);
        console.log('[gg.deals-extension] fetching Steam JSON via background');
        const configuredAccountId = readConfiguredAccountIdFromElement(element);
        await markSourceNewViaPageSyncWidget(STEAM_SOURCE_ID);

        if (!importUrl) {
            console.warn('[gg.deals-extension] No linkToImport URL found; skipping sending data to server');
            await resetSourceStateViaPageSyncWidget(STEAM_SOURCE_ID);
            restoreSyncElementSnapshot(element, initialState);
            unlockElementSyncClick(element);
            return;
        }

        try {
            const syncByImportUrl = syncTarget === 'ignorelist'
                ? syncIgnorelistByImportUrl
                : syncTarget === 'wishlist'
                    ? syncWishlistByImportUrl
                    : syncCollectionByImportUrl;
            const syncedAccount = await syncByImportUrl(importUrl, configuredAccountId, connectUrl);
            await markSourceQueuedViaPageSyncWidget(STEAM_SOURCE_ID);
            persistTrimmedAttribute(element, 'data-username', syncedAccount.username);
            persistTrimmedAttribute(element, 'data-account-id', syncedAccount.accountId);
            console.log('[gg.deals-extension] Steam JSON sent to server successfully');
            unlockElementSyncClick(element);
        } catch (error) {
            if (isSyncCanceledError(error)) {
                await unmarkAsNewViaPageSyncWidget(STEAM_SOURCE_ID);
                restoreSyncElementSnapshot(element, initialState);
                unlockElementSyncClick(element);
                return;
            }

            console.error('[gg.deals-extension] Error fetching Steam JSON:', error);
            await resetSourceStateViaPageSyncWidget(STEAM_SOURCE_ID);
            restoreSyncElementSnapshot(element, initialState);
            unlockElementSyncClick(element);
            if (isSteamAccountNameMissingError(error) || (error instanceof Error && error.message === STEAM_NOT_LOGGED_IN_MESSAGE)) {
                console.warn(`[gg.deals-extension] ${STEAM_NOT_LOGGED_IN_MESSAGE}`);
                await showErrorToast(STEAM_SYNC_ERROR_MESSAGES.platformLogin);
                return;
            }

            if (
                syncTarget === 'ignorelist'
                && String(readServerErrorCode(error)) === String(EMPTY_IGNORE_LIST_SERVER_ERROR_CODE)
            ) {
                await showWarningToast(STEAM_SYNC_ERROR_MESSAGES.emptyIgnoreList);
                return;
            }

            await showErrorToast(STEAM_SYNC_ERROR_MESSAGES.generic);
        }
    }, { capture: true });
}

export default function SteamIntegration(buttonIds?: string[]): void {
    const syncButtonIds = buttonIds ?? [STEAM_COLLECTION_SYNC_BUTTON_ID];

    syncButtonIds.forEach((buttonId) => {
        const syncTarget: SyncTarget = buttonId === STEAM_IGNORELIST_BUTTON_ID
            ? 'ignorelist'
            : buttonId === STEAM_WISHLIST_BUTTON_ID
                ? 'wishlist'
                : 'collection';

        lookForElement(`#${buttonId}`).then((element: Element) => {
            bindSyncButton(element, syncTarget);
        }).catch((error: unknown) => {
            console.warn(`[gg.deals-extension] Steam sync button not found: #${buttonId}`, error);
        });
    });
}
