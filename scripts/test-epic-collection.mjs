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

function loadCollection(fetch) {
    let onMessage;
    const browser = {
        runtime: { onMessage: { addListener: listener => { onMessage = listener; } } },
        storage: {
            local: { get: async () => ({}) }, session: { get: async () => ({}) },
            onChanged: { addListener() {} }
        },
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
            if (name.endsWith('xbox/background')) return { isXboxMessage: () => false };
            return {};
        },
        URL, AbortSignal, fetch,
        console: { log() {}, warn() {}, error() {} }
    });
    return () => onMessage({ type: 'FETCH_EPIC_LIBRARY_ITEMS', accessToken: 'token-A' }, {});
}

test('Epic collection: reject incomplete pages before reporting a complete result', async () => {
    const record = { catalogItemId: 'item', sandboxName: 'game' };
    const first = { records: [record], totalCount: 2, responseMetadata: { nextCursor: 'next' } };
    for (const pages of [
        [{ responseMetadata: {} }], [{ records: [], responseMetadata: {} }],
        [{ ...first, records: [] }], [first, { records: [], totalCount: 2, responseMetadata: {} }], [first, first]
    ]) {
        const session = loadCollection(async () => json(pages.shift()));
        const result = await session();
        assert.equal(result.ok, false);
        assert.equal(result.data, undefined);
    }
    const session = loadCollection(async () => json({ records: [], totalCount: 0, responseMetadata: {} }));
    const result = await session();
    assert.equal(result.ok, true);
    assert.equal(result.pagesCount, 1);
    assert.equal(result.data.length, 0);
});
