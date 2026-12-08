import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const compile = path => ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText;
const constantsModule = { exports: {} };
vm.runInNewContext(compile('../src/utils/sync-constants.ts'), {
    module: constantsModule, exports: constantsModule.exports,
    chrome: { runtime: { getManifest: () => ({ version: 'test' }) } }
});
const constants = constantsModule.exports;
const backgroundCode = compile('../src/background.ts');
const json = (data, status = 200) => new Response(JSON.stringify(data), { status });
const tokenA = { access_token: 'token-A', account_id: 'A', refresh_token: 'refresh-A', expires_in: 3600 };

function loadSession(handleFetch, initialToken = tokenA) {
    let storedToken = initialToken;
    let onMessage;
    const wishlistRequests = [];
    const local = {
        get: async () => ({ [constants.EPIC_TOKEN_STORAGE_KEY]: storedToken }),
        set: async data => { storedToken = data[constants.EPIC_TOKEN_STORAGE_KEY]; }
    };
    const browser = {
        runtime: { onMessage: { addListener: listener => { onMessage = listener; } } },
        storage: { local, session: { get: async () => ({}) }, onChanged: { addListener() {} } },
        tabs: { onRemoved: { addListener() {} } },
        action: { setBadgeText: async () => {} }
    };
    const module = { exports: {} };
    vm.runInNewContext(backgroundCode, {
        module, exports: module.exports,
        require: name => {
            if (name === 'webextension-polyfill') return { default: browser };
            if (name.endsWith('sync-constants')) return constants;
            if (name.endsWith('extension-settings')) return { loadCustomMessagesFromChromeStorage: async () => [] };
            if (name.endsWith('sync-helpers')) return { restoreOriginalIcon: async () => true };
            if (name.endsWith('epic/wishlist')) return { fetchEpicWishlist: async (accessToken, accountId) => {
                wishlistRequests.push({ accessToken, accountId });
                return { elements: ['game'] };
            } };
            if (name.endsWith('xbox/background')) return { isXboxMessage: () => false };
            return {};
        },
        URL, URLSearchParams, Date, Error, btoa,
        fetch: handleFetch,
        console: { log() {}, warn() {}, error() {} }
    });
    return {
        send: message => onMessage(message, {}),
        stored: () => storedToken,
        wishlistRequests
    };
}

test('Epic: forceFresh cannot return a stored account when the browser session has no code', async () => {
    const session = loadSession(async (_url, config) => {
        assert.equal(config.credentials, 'include');
        assert.equal(config.cache, 'no-store');
        return json({});
    });
    const result = await session.send({ type: 'FETCH_EPIC_TOKEN', forceFresh: true });
    assert.equal(result.ok, false);
    assert.match(result.error, /authorizationCode missing|EPIC_AUTH_REQUIRED/);
});

test('Epic: fresh account B never inherits account A’s refresh token', async () => {
    const tokenB = { access_token: 'token-B', account_id: 'B', expires_in: 3600 };
    const session = loadSession(async url => url === constants.EPIC_AUTH_CODE_URL
        ? json({ authorizationCode: 'code-B' }) : json(tokenB));
    const result = await session.send({ type: 'FETCH_EPIC_TOKEN', forceFresh: true });
    assert.equal(result.ok, true);
    assert.equal(result.data.account_id, 'B');
    assert.equal(result.data.refresh_token, undefined);
    assert.equal(session.stored().account_id, 'B');
});

test('Epic: ordinary token requests still reuse a valid stored token', async () => {
    const session = loadSession(() => assert.fail('Unexpected fetch'));
    const result = await session.send({ type: 'FETCH_EPIC_TOKEN' });
    assert.equal(result.ok, true);
    assert.equal(result.data.access_token, tokenA.access_token);
});

test('Epic: session HTTP 401 and an invalid OAuth grant request authentication', async () => {
    for (const failure of ['session', 'grant']) {
        const session = loadSession(async url => {
            if (url === constants.EPIC_AUTH_CODE_URL) return failure === 'session'
                ? new Response('Unauthorized', { status: 401 }) : json({ authorizationCode: 'old-code' });
            return json({ error: 'invalid_grant', error_description: 'Code expired' }, 400);
        });
        const result = await session.send({ type: 'FETCH_EPIC_TOKEN', forceFresh: true });
        assert.equal(result.ok, false);
        assert.equal(result.error, constants.EPIC_AUTH_REQUIRED);
    }
});

test('Epic wishlist: a storage update cannot change the account pinned to a sync token', async () => {
    const session = loadSession(() => assert.fail('Unexpected fetch'), { access_token: 'token-B', account_id: 'B' });
    const result = await session.send({ type: 'FETCH_EPIC_LIBRARY_ITEMS', isWishlist: true,
        accessToken: 'token-A', accountId: 'A' });
    assert.equal(result.ok, true);
    assert.deepEqual(session.wishlistRequests, [{ accessToken: 'token-A', accountId: 'A' }]);
});

test('Epic wishlist: legacy messages can only use storage belonging to the supplied token', async () => {
    const session = loadSession(() => assert.fail('Unexpected fetch'));
    assert.equal((await session.send({ type: 'FETCH_EPIC_LIBRARY_ITEMS', isWishlist: true,
        accessToken: 'token-A' })).ok, true);
    const mismatch = await session.send({ type: 'FETCH_EPIC_LIBRARY_ITEMS', isWishlist: true,
        accessToken: 'token-B' });
    assert.equal(mismatch.ok, false);
    assert.equal(mismatch.error, constants.EPIC_AUTH_REQUIRED);
    assert.equal(session.wishlistRequests.length, 1);
});

test('Epic collection: HTTP 401 requests login while service failures retain their error', async () => {
    for (const status of [401, 503]) {
        const session = loadSession(async () => status === 401
            ? new Response('Unauthorized', { status }) : json({ errorMessage: 'Service unavailable' }, status));
        const result = await session.send({ type: 'FETCH_EPIC_LIBRARY_ITEMS', accessToken: 'token-A' });
        assert.equal(result.ok, false);
        assert.equal(result.error, status === 401 ? constants.EPIC_AUTH_REQUIRED : 'Service unavailable');
    }
});
