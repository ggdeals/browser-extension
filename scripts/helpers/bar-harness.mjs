import { existsSync, readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const compiled = new Map();
export function compile(file) {
    if (!compiled.has(file.href)) {
        compiled.set(file.href, ts.transpileModule(
            readFileSync(file, 'utf8').replaceAll('import.meta.env', '({})'),
            { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
        ).outputText);
    }
    return compiled.get(file.href);
}

export function harness(url, { headings = {}, schemas = [], buttons = [], onTimer } = {}) {
    let now = 0;
    const elements = new Map(Object.entries(headings).map(([selector, textContent]) => [selector, { textContent }]));
    const scripts = schemas.map((schema) => ({ textContent: typeof schema === 'string' ? schema : JSON.stringify(schema) }));
    const links = [];
    const requests = [];
    const window = { location: new URL(url), setTimeout(callback, delay) {
        now += delay;
        onTimer?.({ links, elements, scripts, buttons, window });
        queueMicrotask(callback);
    } };
    const document = {
        title: 'A stale document title',
        get URL() { return window.location.href; },
        querySelector(selector) { return elements.get(selector) ?? (selector.startsWith('script[') ? scripts[0] : null); },
        querySelectorAll(selector) { return selector === 'button' ? buttons : selector.startsWith('script[') ? scripts : links; },
    };
    const modules = new Map();
    const settings = { getNormalizedSettings: async () => ({ barEnabled: true, platform: 'pc', region: 'pl' }),
        isInvalidApiKeyResponse: () => false };
    const browser = { storage: { local: { get: async () => ({}) } }, runtime: {
        sendMessage: async (request) => {
            requests.push(request);
            return { ok: true, data: { success: true, data: [{ title: 'Matched game' }] } };
        },
    } };

    function load(path, parent = new URL('../../src/bar/js/source.ts', import.meta.url)) {
        let file = new URL(path, parent);
        if (!existsSync(file)) file = new URL(`${file.href}.ts`);
        else if (!file.pathname.endsWith('.ts')) file = new URL(`${file.href}/index.ts`);
        if (modules.has(file.href)) return modules.get(file.href).exports;
        const module = { exports: {} };
        modules.set(file.href, module);
        vm.runInNewContext(compile(file), {
            module, exports: module.exports, URL, window, document, Date: { now: () => now },
            console: { log() {}, warn() {}, info() {} },
            require: (name) => {
                if (name === 'webextension-polyfill') return { default: browser };
                if (name.endsWith('/utils/extension-settings')) return settings;
                if (name.endsWith('/utils/extension-settings-constants')) return {};
                if (name.endsWith('/utils/i18n') || name === './responsive') return {};
                return load(name, file);
            },
        });
        return module.exports;
    }
    return { load, window, document, elements, scripts, buttons, links, requests };
}
