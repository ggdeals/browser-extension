import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const compiledModules = new Map();
function compile(path) {
    if (!compiledModules.has(path)) {
        compiledModules.set(path, ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
            compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
        }).outputText);
    }
    return compiledModules.get(path);
}

const providers = {
    nintendo: { account: 'FETCH_NINTENDO_ACCOUNT', collection: 'FETCH_NINTENDO_COLLECTION', wishlist: 'FETCH_NINTENDO_WISHLIST' },
    playstation: { account: 'FETCH_PLAYSTATION_ACCOUNT', collection: 'FETCH_PLAYSTATION_COLLECTION', wishlist: 'FETCH_PLAYSTATION_WISHLIST' },
    epic: { account: 'FETCH_EPIC_TOKEN', collection: 'FETCH_EPIC_LIBRARY_ITEMS', wishlist: 'FETCH_EPIC_LIBRARY_ITEMS' },
    steam: { account: 'FETCH_STEAM_ACCOUNT_NAME', collection: 'FETCH_STEAM_USERDATA', wishlist: 'FETCH_STEAM_USERDATA', ignorelist: 'FETCH_STEAM_USERDATA' }
};
// IDs, labels and routes emitted by the GG.deals sync widgets and settings popup.
const widgets = {
    steam: { source: 64, prefix: 'steam', label: 'Steam + DLCs sync' },
    epic: { source: 128, prefix: 'epic', label: 'Epic Games sync' },
    playstation: { source: 256, prefix: 'ps', label: 'PlayStation sync' },
    nintendo: { source: 512, prefix: 'nintendo', label: 'Nintendo sync' }
};
const steamData = { rgOwnedApps: [10], rgOwnedPackages: [20], rgWishlist: [30], rgIgnoredApps: { 40: 0 }, rgIgnoredPackages: {} };
const psGames = [{ productId: 'UP0000-PPSA00001_00-TESTPRODUCT00001', membership: 'PS_PLUS' }, { conceptId: '10000001' }];
const psWishlist = {
    ROOT_QUERY: { __typename: 'Query', 'storeWishlistSecure({})': [{ __ref: 'Concept:10000001' }] },
    'Concept:10000001': { __typename: 'Concept', id: '10000001' }
};
const asJson = (value) => JSON.parse(JSON.stringify(value));

class FakeElement {
    constructor(id = '', attributes = {}) {
        this.id = id;
        this.attributes = attributes;
        this.dataset = {};
        this.style = {};
        this.childNodes = [];
        const classes = new Set();
        this.classList = { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c) };
    }
    getAttribute(name) { return this.attributes[name] ?? null; }
    setAttribute(name, value) { this.attributes[name] = value; }
    removeAttribute(name) { delete this.attributes[name]; }
    matches() { return false; }
    closest() { return null; }
    querySelector() { return null; }
    replaceChildren() {}
    addEventListener(_name, callback) { this.click = callback; }
}

function loadSync(provider, target, options = {}) {
    const { confirmed = true, accountConnected = true, username = 'player', accountId = 'account-1', libraryAccountId = accountId,
        libraryUsername = username, importError, connectError, configuredUsername = '', configuredAccountId = '',
        libraryData, steamAccounts, openSteam = false, fetch } = options;
    const events = [];
    const posts = [];
    let importAttempts = 0;
    let accountAttempts = 0;
    let backgroundHandler;
    const { source, prefix, label } = widgets[provider];
    const providerConnectUrl = `/settings/connectExtension/?source=${source}`;
    const targetName = target[0].toUpperCase() + target.slice(1);
    const importUrl = `/extensionImport/${prefix}${targetName}/`;
    const element = new FakeElement(`${prefix}-${target}-sync-btn`, {
        'data-link-to-import': importUrl, 'data-connect-url': providerConnectUrl,
        'data-username': configuredUsername, 'data-account-id': configuredAccountId
    });
    const row = new FakeElement();
    row.querySelector = (selector) => selector.includes('.sync-provider-name') ? { textContent: label } : null;
    element.closest = (selector) => selector.includes('.sync-provider-item') ? row : null;
    const settings = new FakeElement();
    settings.querySelectorAll = () => [element];
    const body = new FakeElement();
    if (options.settings) body.classList.add('user-settings-page');
    const document = {
        body, documentElement: new FakeElement(),
        querySelector: (selector) => selector === '#ggdeals-sync-btn .active-label' ? null : settings,
        getElementById: (id) => id === element.id ? element : null
    };
    const sendRuntimeMessage = async (message) => {
        if (message.type === 'OPEN_URL_IN_NEW_TAB') {
            events.push(['open-tab', message.url]);
            return { ok: true };
        }
        events.push(['fetch', message.type]);
        if (backgroundHandler) return backgroundHandler(message, {});
        if (message.type === providers[provider].account) {
            if (options.accountError) return { ok: false, error: options.accountError };
            if (!accountConnected) return { ok: false, error: 'AUTH_REQUIRED' };
            if (steamAccounts) return steamAccounts[accountAttempts++];
            const accounts = {
                nintendo: { accountId, username },
                playstation: { accountId, onlineId: username },
                epic: { access_token: 'token', account_id: accountId, displayName: username },
                steam: { steamid: accountId, account_name: username }
            };
            return { ok: true, data: accounts[provider] };
        }
        assert.equal(message.type, providers[provider][target]);
        if (provider === 'epic') {
            assert.equal(message.isWishlist, target === 'wishlist');
            assert.equal(message.accessToken, 'token');
            assert.equal(message.accountId, accountId);
        }
        if (options.libraryError) return { ok: false, error: options.libraryError };
        if (options.libraryResponse) return options.libraryResponse;
        const libraries = {
            nintendo: { accountId: libraryAccountId, username: libraryUsername, items: ['game'], pagesCount: target === 'collection' ? 2 : 1 },
            playstation: {
                accountId: libraryAccountId, onlineId: libraryUsername,
                ...(target === 'collection' ? { games: psGames, pagesCount: 1 } : { apolloState: psWishlist })
            },
            epic: target === 'wishlist' ? { elements: ['game'] } : ['game'],
            steam: steamData
        };
        return { ok: true, pagesCount: 1, data: libraryData ?? libraries[provider] };
    };
    const modules = new Map();
    const { readConfiguredAccountIdFromElement, readTrimmedAttribute } = load('../src/utils/sync-helpers.ts');
    const helpers = {
        requestUserIdConsentViaPageSwal: async () => { events.push(['confirm']); return confirmed; },
        sendRuntimeMessage,
        sendMessageToServer: async (url, payload) => {
            const action = url.includes('/settings/connectExtension/') ? 'connect' : 'import';
            events.push([action]);
            posts.push({ action, url, payload });
            if (action === 'connect' && connectError) throw new Error(connectError);
            if (action === 'import' && importAttempts++ === 0 && importError) throw new Error(importError);
        },
        markSourceNewViaPageSyncWidget: async () => { events.push(['sync-start']); },
        markSourceQueuedViaPageSyncWidget: async () => { events.push(['queued']); },
        resetSourceStateViaPageSyncWidget: async () => { events.push(['reset']); },
        unmarkAsNewViaPageSyncWidget: async () => { events.push(['unmark']); },
        toErrorMessage: (error) => error.message ?? String(error),
        bindSyncPaginationProgressDescription: () => () => {},
        isElementInSyncingState: () => false,
        isSyncCanceledError: (error) => error.message.includes('Sync canceled:'),
        lockElementSyncClick: () => {}, unlockElementSyncClick: () => {},
        lookForElement: async () => element,
        persistTrimmedAttribute: (el, name, value) => el.setAttribute(name, value.trim()),
        readConfiguredAccountIdFromElement,
        readTrimmedAttribute,
        restoreSyncElementSnapshot: () => {}, snapshotSyncElement: () => null,
        callSwal: async () => { events.push(['login-dialog']); return openSteam; },
        readServerErrorCode: (error) => error.serverCode,
        showErrorToast: async (message) => { events.push(['error-toast', message]); },
        showWarningToast: async (message) => { events.push(['warning-toast', message]); },
        refreshExtensionSettingsPopupViaPage: async () => { events.push(['refresh-settings']); }
    };
    function load(path) {
        if (modules.has(path)) return modules.get(path);
        const module = { exports: {} };
        modules.set(path, module.exports);
        const require = (name) => {
            if (name.endsWith('sync-constants')) return load('../src/utils/sync-constants.ts');
            if (name.endsWith('sync-error-messages')) return load('../src/utils/sync-error-messages.ts');
            if (name.endsWith('sync-helpers')) return helpers;
            if (name.endsWith('sync-completeness')) return load('../src/utils/sync-completeness.ts');
            if (name.endsWith('sync-account')) return load('../src/utils/sync-account.ts');
            if (name === 'webextension-polyfill') return { default: { runtime: { sendMessage: sendRuntimeMessage } } };
            if (name === './extension-settings') return {};
            if (name.startsWith('./integrations/')) return load(`../src/${name.slice(2)}/index.ts`);
            throw new Error(`Unexpected dependency: ${name}`);
        };
        vm.runInNewContext(compile(path), {
            module, exports: module.exports, require, document, Element: FakeElement,
            MutationObserver: class { observe() {} },
            chrome: { runtime: { getManifest: () => ({ version: 'test' }), getURL: (path) => `extension://${path}` } },
            window: { location: { origin: 'https://gg.deals', hostname: 'gg.deals', pathname: '/' }, setTimeout: (callback) => callback() },
            URL, console: { log() {}, warn() {}, error() {} }
        });
        modules.set(path, module.exports);
        return module.exports;
    }
    if (fetch) {
        const backgroundBrowser = {
            runtime: { onMessage: { addListener: (listener) => { backgroundHandler = listener; } } },
            storage: { onChanged: { addListener() {} }, local: { get: async () => ({}) }, session: { get: async () => ({}) } },
            tabs: { onRemoved: { addListener() {} } },
            action: { setBadgeText: async () => {} }
        };
        vm.runInNewContext(compile('../src/background.ts'), {
            exports: {},
            require: (name) => {
                if (name.endsWith('sync-constants')) return load('../src/utils/sync-constants.ts');
                if (name === 'webextension-polyfill') return { default: backgroundBrowser };
                if (name.endsWith('xbox/background')) return { isXboxMessage: () => false };
                if (name.endsWith('extension-settings')) return { loadCustomMessagesFromChromeStorage: async () => [] };
                if (name.endsWith('sync-helpers')) return { restoreOriginalIcon: async () => true };
                return {};
            },
            fetch, URL, setTimeout, clearTimeout, console: { log() {}, warn() {}, error() {} }
        });
    }
    const sync = load(`../src/integrations/${provider}/index.ts`);
    const syncByImportUrl = sync[`sync${targetName}ByImportUrl`];
    return {
        events, posts, element,
        run: (name = configuredUsername, id = configuredAccountId, connectUrl = providerConnectUrl) => {
            if (provider === 'steam') return syncByImportUrl(importUrl, id, connectUrl);
            if (provider === 'playstation') return syncByImportUrl(importUrl, name, undefined, connectUrl, id);
            return syncByImportUrl(importUrl, name, connectUrl, id);
        },
        click: async () => {
            if (options.settings) load('../src/content-settings.ts');
            else {
                sync.default([element.id]);
                await Promise.resolve();
            }
            await element.click({ preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {}, target: element });
        }
    };
}

for (const [provider, targets] of Object.entries(providers)) {
    for (const target of Object.keys(targets).filter((t) => t !== 'account')) {
        const accountFetch = ['fetch', targets.account];
        const libraryFetch = ['fetch', targets[target]];
        test(`${provider} ${target}: confirm before library fetch, preserving connect/import payloads`, async () => {
            const { run, events, posts } = loadSync(provider, target);
            await run();
            assert.deepEqual(events, provider === 'steam'
                ? [accountFetch, ['confirm'], libraryFetch, ['connect'], ['import']]
                : [accountFetch, ['confirm'], ['connect'], libraryFetch, ['import']]);
            assert.equal(posts[0].payload.accountId, 'account-1');
            assert.equal(posts[0].payload.username, 'player');
            assert.equal(posts[0].payload.version, 'test');
            assert.equal(posts[0].payload.overwrite, undefined);
            const imported = posts[1].payload.data;
            if (provider === 'steam') {
                assert.deepEqual(asJson(posts[0].payload.data), steamData);
                assert.deepEqual(asJson(imported), steamData);
            } else if (provider === 'playstation') {
                assert.deepEqual(asJson(imported), target === 'collection' ? [{ games: psGames }] : psWishlist);
            } else if (provider === 'nintendo') {
                assert.deepEqual(asJson(imported), target === 'collection' ? [{ games: ['game'] }] : ['game']);
            }
        });
        test(`${provider} ${target}: matching connected account needs no new confirmation`, async () => {
            const { run, events } = loadSync(provider, target);
            await run('player', 'account-1');
            assert.deepEqual(events, [accountFetch, libraryFetch, ['import']]);
        });
        test(`${provider} ${target}: cancellation prevents library fetch and POST`, async () => {
            const { run, events } = loadSync(provider, target, { confirmed: false });
            await assert.rejects(run(), /Sync canceled: account not confirmed/);
            assert.deepEqual(events, [accountFetch, ['confirm']]);
        });
        test(`${provider} ${target}: authentication failure prevents library fetch`, async () => {
            const { run, events } = loadSync(provider, target, { accountConnected: false });
            await assert.rejects(run(), /AUTH_REQUIRED/);
            assert.deepEqual(events, [accountFetch]);
        });
        test(`${provider} ${target}: a username with an empty configured ID requires a first connection`, async () => {
            const { click, events, posts } = loadSync(provider, target, { configuredUsername: 'player' });
            await click();
            assert.deepEqual(events.slice(0, 3), [['sync-start'], accountFetch, ['confirm']]);
            assert.equal(posts[0].action, 'connect');
            assert.equal(posts[0].payload.overwrite, undefined);
        });
        test(`${provider} ${target}: server mismatch reconnects with consent and retries once`, async () => {
            const { run, events, posts } = loadSync(provider, target, { importError: 'Invalid accountId: old-id' });
            await run('player', 'account-1');
            assert.deepEqual(events, [accountFetch, libraryFetch, ['import'], ['confirm'], ['connect'], ['import']]);
            assert.equal(posts[1].payload.overwrite, true);
        });
        test(`${provider} ${target}: canceled mismatch recovery does not overwrite`, async () => {
            const { run, events } = loadSync(provider, target, { importError: 'Invalid accountId: old-id', confirmed: false });
            await assert.rejects(run('player', 'account-1'), /Sync canceled:/);
            assert.deepEqual(events, [accountFetch, libraryFetch, ['import'], ['confirm']]);
        });
        test(`${provider} ${target}: unrelated import errors never reconnect`, async () => {
            const { run, events } = loadSync(provider, target, { importError: 'server unavailable' });
            await assert.rejects(run('player', 'account-1'), /server unavailable/);
            assert.deepEqual(events, [accountFetch, libraryFetch, ['import']]);
        });
        test(`${provider} ${target}: mismatch after a new connection is not retried`, async () => {
            const { run, events } = loadSync(provider, target, { importError: 'Invalid accountId: old-id' });
            await assert.rejects(run(), /Invalid accountId:/);
            assert.equal(events.filter(([a]) => a === 'confirm').length, 1);
            assert.equal(events.filter(([a]) => a === 'connect').length, 1);
            assert.equal(events.filter(([a]) => a === 'import').length, 1);
        });
        test(`${provider} ${target}: missing connect URL prevents library fetch`, async () => {
            const { run, events } = loadSync(provider, target);
            await assert.rejects(run('', '', null), /Missing connect URL/);
            assert.deepEqual(events, [accountFetch, ['confirm']]);
        });
        test(`${provider} ${target}: tile cancellation restores widget without queuing or fetching`, async () => {
            const { click, events } = loadSync(provider, target, { confirmed: false });
            await click();
            assert.deepEqual(events, [['sync-start'], accountFetch, ['confirm'], ['unmark']]);
        });
        test(`${provider} ${target}: tile queues only after importing`, async () => {
            const { click, events, element } = loadSync(provider, target);
            await click();
            assert.equal(events[0][0], 'sync-start');
            assert.deepEqual(events.slice(-2), [['import'], ['queued']]);
            assert.equal(element.getAttribute('data-username'), 'player');
            assert.equal(element.getAttribute('data-account-id'), 'account-1');
        });
        test(`${provider} ${target}: changed account ID prompts even with the same username`, async () => {
            const { click, posts, events } = loadSync(provider, target, {
                configuredUsername: 'player', configuredAccountId: 'account-2'
            });
            await click();
            assert.equal(posts[0].payload.overwrite, true);
            assert.deepEqual(events.slice(1, -1), provider === 'steam'
                ? [accountFetch, ['confirm'], libraryFetch, ['connect'], ['import']]
                : [accountFetch, ['confirm'], ['connect'], libraryFetch, ['import']]);
        });
        test(`${provider} ${target}: the configured ID matches with an empty or outdated username`, async () => {
            for (const configuredUsername of ['', 'old-player']) {
                const { click, events, element } = loadSync(provider, target, { configuredUsername, configuredAccountId: 'account-1' });
                await click();
                assert.deepEqual(events, [['sync-start'], accountFetch, libraryFetch, ['import'], ['queued']]);
                assert.equal(element.getAttribute('data-username'), 'player');
            }
        });
        test(`${provider} ${target}: failed connection stops sync before import`, async () => {
            const { run, events } = loadSync(provider, target, { connectError: 'connection failed' });
            await assert.rejects(run(), /connection failed/);
            assert.deepEqual(events, provider === 'steam'
                ? [accountFetch, ['confirm'], libraryFetch, ['connect']]
                : [accountFetch, ['confirm'], ['connect']]);
        });
        if (provider === 'nintendo' || provider === 'playstation') {
            test(`${provider} ${target}: the same live account ID allows a changed username`, async () => {
                const { run, events } = loadSync(provider, target, { libraryUsername: 'new-player' });
                await run('player', 'account-1');
                assert.deepEqual(events, [accountFetch, libraryFetch, ['import']]);
            });
            test(`${provider} ${target}: account switch during fetch prevents import`, async () => {
                const { run, events } = loadSync(provider, target, { libraryAccountId: 'account-2' });
                await assert.rejects(run('player', 'account-1'), /account changed during/);
                assert.deepEqual(events, [accountFetch, libraryFetch]);
            });
        }
    }
    test(`${provider}: settings cancellation restores UI without queuing or fetching`, async () => {
        const target = provider === 'playstation' ? 'wishlist' : 'collection';
        const { click, events, element } = loadSync(provider, target, { confirmed: false, settings: true });
        await click();
        assert.deepEqual(events, [['fetch', targets.account], ['confirm']]);
        assert.equal(element.dataset.ggdealsSyncBusy, '0');
        assert.equal(element.classList.contains('syncing'), false);
    });
    test(`${provider}: settings connect through the supplied URL without changing collection queue state`, async () => {
        const target = provider === 'playstation' ? 'wishlist' : 'collection';
        const { click, events, posts, element } = loadSync(provider, target, { settings: true });
        await click();
        // Existing providers post account/library data to the supplied connect URL.
        assert.deepEqual(events.slice(-2), [['connect'], ['refresh-settings']]);
        assert.equal(events.some(([type]) => ['sync-start', 'queued', 'reset', 'unmark'].includes(type)), false);
        assert.equal(posts.length, 2);
        assert.ok(posts[1].payload.data);
        assert.equal(element.getAttribute('data-account-id'), 'account-1');
        assert.equal(element.getAttribute('data-username'), 'player');
        assert.equal(element.dataset.ggdealsSyncBusy, '0');
        assert.equal(element.classList.contains('syncing'), false);
        assert.equal(element.classList.contains('connected'), true);
    });
}

test('Nintendo: missing nickname still confirms by account ID and imports', async () => {
    const { run, events, posts } = loadSync('nintendo', 'collection', { username: '', libraryUsername: 'nickname' });
    await run();
    assert.equal(events[1][0], 'confirm');
    assert.equal(posts[1].payload.accountId, 'account-1');
});

test('Nintendo: configured username is never attached to a different account ID', async () => {
    const { run, posts } = loadSync('nintendo', 'collection', { username: '', libraryUsername: '' });
    await run('old-player', 'account-2');
    assert.equal(posts[0].payload.username, '');
    assert.equal(posts[0].payload.overwrite, true);
});

test('Steam: a missing store session opens Steam and retries account lookup before reading userdata', async () => {
    const { click, events, posts } = loadSync('steam', 'wishlist', {
        configuredAccountId: '76561198000000001', openSteam: true,
        steamAccounts: [
            { ok: false, error: 'Could not extract Steam account info from application_config[data-userinfo]' },
            { ok: true, data: { account_name: 'player', steamid: '76561198000000001' } }
        ]
    });
    await click();
    assert.deepEqual(events, [
        ['sync-start'], ['fetch', 'FETCH_STEAM_ACCOUNT_NAME'], ['login-dialog'], ['open-tab', 'https://store.steampowered.com/login/'],
        ['fetch', 'FETCH_STEAM_ACCOUNT_NAME'], ['fetch', 'FETCH_STEAM_USERDATA'], ['import'], ['queued']
    ]);
    assert.equal(posts[0].payload.accountId, '76561198000000001');
});

test('Steam: unavailable userdata after consent prevents connecting the account', async () => {
    const { run, events } = loadSync('steam', 'ignorelist', { libraryError: 'HTTP 503' });
    await assert.rejects(run(), /HTTP 503/);
    assert.deepEqual(events, [['fetch', 'FETCH_STEAM_ACCOUNT_NAME'], ['confirm'], ['fetch', 'FETCH_STEAM_USERDATA']]);
});

const psAccountId = '9007199254740993123';
function psPage(accountId, onlineId, apolloState) {
    const props = { appProps: { session: { userData: { accountId, onlineId } } }, apolloState };
    return new Response(`<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props })}</script>`);
}

for (const target of ['collection', 'wishlist']) {
    test(`PlayStation ${target}: a different account cannot borrow the configured online ID`, async () => {
        const { run, posts } = loadSync('playstation', target, { username: null });
        await assert.rejects(run('OldOnlineID', 'account-2'), /PlayStation username is missing/);
        assert.deepEqual(posts, []);
    });

    test(`PlayStation ${target}: the widget and background preserve the account ID and importer payload`, async () => {
        const urls = [];
        const { click, posts, events, element } = loadSync('playstation', target, {
            configuredAccountId: psAccountId, configuredUsername: 'OldOnlineID',
            fetch: async (url) => {
                urls.push(url);
                if (target === 'wishlist') return psPage(psAccountId, 'CurrentOnlineID', psWishlist);
                const last = new URL(url).searchParams.get('page') === '2';
                return psPage(psAccountId, 'CurrentOnlineID', {
                    ROOT_QUERY: {
                        'purchasedTitlesRetrieve({})': {
                            games: [psGames[last ? 1 : 0]], pageInfo: { size: 1, offset: last ? 1 : 0, totalCount: 2, isLast: last }
                        }
                    }
                });
            }
        });
        await click();
        const page = target === 'collection' ? 'recently-purchased' : 'wishlist';
        const baseUrl = `https://library.playstation.com/${page}`;
        assert.deepEqual(urls, target === 'collection' ? [baseUrl, baseUrl, `${baseUrl}?page=2`] : [baseUrl, baseUrl]);
        assert.deepEqual(events, [
            ['sync-start'], ['fetch', 'FETCH_PLAYSTATION_ACCOUNT'], ['fetch', providers.playstation[target]], ['import'], ['queued']
        ]);
        assert.deepEqual(asJson(posts), [{
            action: 'import',
            url: target === 'collection'
                ? 'https://gg.deals/extensionImport/psCollection/'
                : 'https://gg.deals/extensionImport/psWishlist/',
            payload: {
                version: 'test', username: 'CurrentOnlineID', accountId: psAccountId,
                complete: true, pagesCount: target === 'collection' ? 2 : 1,
                totalItems: target === 'collection' ? psGames.length : 1,
                data: target === 'collection' ? [{ games: psGames }] : psWishlist
            }
        }]);
        assert.equal(element.getAttribute('data-account-id'), psAccountId);
        assert.equal(element.getAttribute('data-username'), 'CurrentOnlineID');
    });
}

test('PlayStation collection: a later background page for a different account prevents importing mixed data', async () => {
    const { run, posts } = loadSync('playstation', 'collection', {
        configuredAccountId: psAccountId,
        fetch: async (url) => {
            const last = new URL(url).searchParams.get('page') === '2';
            return psPage(last ? '9007199254740993124' : psAccountId, 'CurrentOnlineID', {
                ROOT_QUERY: {
                    'purchasedTitlesRetrieve({})': {
                        games: [psGames[last ? 1 : 0]], pageInfo: { size: 1, offset: last ? 1 : 0, totalCount: 2, isLast: last }
                    }
                }
            });
        }
    });
    await assert.rejects(run(), /PlayStation account changed during collection sync/);
    assert.deepEqual(posts, []);
});

test('Epic: an expired store session shows the login dialog without queuing an import or generic error', async () => {
    const { click, events, posts } = loadSync('epic', 'wishlist', {
        configuredUsername: 'player', configuredAccountId: 'account-1',
        libraryError: 'EPIC_WISHLIST_AUTH_REQUIRED'
    });
    await click();
    assert.deepEqual(events.slice(-2), [['reset'], ['login-dialog']]);
    assert.equal(events.some(([type]) => type === 'queued' || type === 'error-toast'), false);
    assert.equal(posts.length, 0);
});

for (const target of ['collection', 'wishlist']) {
    test(`Epic ${target}: an authentication failure requests login before any POST`, async () => {
        const { click, events, posts } = loadSync('epic', target, { accountError: 'EPIC_AUTH_REQUIRED' });
        await click();
        assert.deepEqual(events, [['sync-start'], ['fetch', 'FETCH_EPIC_TOKEN'], ['reset'], ['login-dialog']]);
        assert.equal(posts.length, 0);
    });
}

test('Epic settings: an authentication failure restores the Connect control', async () => {
    const { click, events, posts, element } = loadSync('epic', 'collection', {
        settings: true, accountError: 'EPIC_AUTH_REQUIRED'
    });
    await click();
    assert.deepEqual(events, [['fetch', 'FETCH_EPIC_TOKEN'], ['login-dialog']]);
    assert.equal(posts.length, 0);
    assert.equal(element.dataset.ggdealsSyncBusy, '0');
    assert.equal(element.classList.contains('syncing'), false);
});

test('Epic: a missing display name never reuses a different account’s configured username', async () => {
    const { run, posts } = loadSync('epic', 'collection', { username: '' });
    await run('old-player', 'account-2');
    assert.equal(posts[0].payload.username, '');
    assert.equal(posts[0].payload.overwrite, true);
});

test('Epic: importer authentication errors retain the generic error flow', async () => {
    const { click, events } = loadSync('epic', 'collection', {
        configuredAccountId: 'account-1', importError: 'Request failed (HTTP 401)'
    });
    await click();
    assert.deepEqual(events.slice(-3), [
        ['import'], ['reset'], ['error-toast', 'We encountered problems during Epic sync. Please try again later.']
    ]);
});

test('only explicit empty lists produce complete imports', async () => {
    const steamData = { rgOwnedApps: [], rgOwnedPackages: [], rgWishlist: [], rgIgnoredApps: [], rgIgnoredPackages: [] };
    const accountId = 'account-1';
    const cases = [
        ['steam', 'wishlist', { ...steamData, rgOwnedApps: [42] }, steamData],
        ['steam', 'collection', { ...steamData, rgWishlist: [42] }, steamData],
        ['steam', 'ignorelist', { ...steamData, rgWishlist: [42] }, steamData],
        ['epic', 'collection', [], {}], ['epic', 'wishlist', { elements: [] }, {}],
        ['playstation', 'wishlist', { accountId, apolloState: { ROOT_QUERY: { __typename: 'Query', storeWishlistSecure: [] } } },
            { accountId, apolloState: { ROOT_QUERY: { __typename: 'Query' } } }],
        ['playstation', 'collection', { accountId, games: [], pagesCount: 1 }, { accountId, games: [] }],
        ['nintendo', 'wishlist', { accountId, items: [], pagesCount: 1 }, { items: [], pagesCount: 1 }],
        ['nintendo', 'collection', { accountId, items: [], pagesCount: 2 }, { accountId, items: [], pagesCount: 1 }]
    ];
    for (const [provider, target, valid, ambiguous] of cases) {
        const setup = data => loadSync(provider, target, { libraryResponse: { ok: true, pagesCount: 1, data } });
        const good = setup(valid);
        await good.run('player', accountId);
        assert.equal(good.posts.length, 1);
        const { complete, totalItems, pagesCount } = good.posts[0].payload;
        assert.deepEqual([complete, totalItems, pagesCount], [true, 0, valid.pagesCount ?? 1]);
        const bad = setup(ambiguous);
        await assert.rejects(bad.run('player', accountId));
        assert.equal(bad.posts.length, 0);
    }
});
