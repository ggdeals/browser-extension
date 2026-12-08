import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';
import { compile, harness } from './helpers/bar-harness.mjs';

const source = harness('https://www.loaded.com/').load('./source.ts');

test('Newegg hardware never sends a bar lookup even with game categories in navigation', async () => {
    const h = harness('https://www.newegg.com/msi-graphics-card/p/N82E16814982011', {
        headings: { 'h1.product-title': 'MSI GeForce RTX 5070 Ti' },
        schemas: [{ '@type': 'BreadcrumbList', itemListElement: [
            { item: { name: 'Components & Storage', '@id': 'https://www.newegg.com/Components-Storage/Store/ID-1' } },
            { item: { name: 'GPUs / Video Graphics Cards', '@id': 'https://www.newegg.com/GPUs-Video-Graphics-Cards/SubCategory/ID-48' } },
        ] }],
    });
    h.links.push({ href: 'https://www.newegg.com/Digital-Games/Category/ID-377' });
    assert.equal(await h.load('./source.ts').shouldInjectBottomBar(), false);
    assert.equal(h.requests.length, 0);
});

test('Newegg digital games and gaming gift cards pass, unrelated gift cards do not', () => {
    for (const [category, expected] of [['377', 'eligible'], ['3190', 'eligible'], ['293', 'ineligible']]) {
        const h = harness('https://www.newegg.com/p/N82E16888026012', {
            schemas: [{ '@type': 'BreadcrumbList', itemListElement: [{ item: {
                '@id': `https://www.newegg.com/category/${category === '377' || category === '293' ? 'Category' : 'SubCategory'}/ID-${category}`,
            } }] }],
        });
        assert.equal(h.load('../integrations/newegg/index.ts').resolveNeweggPageEligibility().status, expected);
    }
});

test('Loaded rejects ItemList recommendations and accepts only the current product', async () => {
    const url = 'https://www.loaded.com/gift-cards';
    const h = harness(url, { headings: { h1: 'Gift Cards' }, schemas: [
        { '@type': 'ItemList', itemListElement: [{ item: { '@type': 'Product', url, name: 'Unrelated recommendation' } }] },
    ] });
    const integration = h.load('../integrations/loaded/index.ts');
    assert.equal(integration.resolveLoadedPageEligibility().status, 'unknown');
    assert.equal(await h.load('./source.ts').shouldInjectBottomBar(), false);
    assert.equal(h.requests.length, 0);
    h.scripts[0].textContent = JSON.stringify({ '@type': 'Product', url: 'https://www.loaded.com/example-game-pc-steam', name: 'Example Game' });
    assert.equal(integration.resolveLoadedPageEligibility().status, 'unknown');
    h.window.location.href = 'https://www.loaded.com/example-game-pc-steam?utm_source=example';
    assert.equal(integration.resolveLoadedPageEligibility().status, 'eligible');
});

test('Keycense ignores stale metadata after SPA navigation to checkout or login', async () => {
    const productUrl = 'https://www.keycense.com/example-game-steam';
    const h = harness(productUrl, { schemas: [{ '@graph': [
        { '@type': 'Product', '@id': `${productUrl}#product`, name: 'Example Game | Steam' },
    ] }] });
    const integration = h.load('../integrations/keycense/index.ts');
    assert.equal(integration.resolveKeycensePageEligibility().status, 'eligible');
    assert.equal(integration.resolveKeycenseTitle(), 'Example Game | Steam');
    h.window.location.href = 'https://www.keycense.com/login?destination=%2Fcheckout';
    assert.equal(integration.resolveKeycensePageEligibility().status, 'unknown');
    assert.equal(await h.load('./source.ts').shouldInjectBottomBar(), false);
    assert.equal(h.requests.length, 0);
});

test('GameBillet and Gameseal use product headings instead of category headings', () => {
    for (const [integration, resolver, selector] of [
        ['gamebillet', 'resolveGameBilletTitle', 'h1.product-title-big'],
        ['gameseal', 'resolveGamesealTitle', 'h1.product-detail-name'],
    ]) {
        const h = harness(`https://www.${integration}.com/catalog`, { headings: { h1: 'Catalog' } });
        const resolve = h.load(`../integrations/${integration}/index.ts`)[resolver];
        assert.equal(resolve(), null);
        h.elements.set(selector, { textContent: '  The Forest  ' });
        assert.equal(resolve(), 'The Forest');
    }
});

test('registered GOG and EA integrations send game titles and retain EA offer identity', async () => {
    for (const [url, selector, title, expectedUrl] of [
        ['https://www.gog.com/en/game/example_game', 'h1.productcard-basics__title', 'Example Game', 'https://www.gog.com/en/game/example_game'],
        ['https://www.ea.com/games/example-series/example-game/buy/checkout?platform=EA-APP&edition=standard', 'h1', 'Example Game', 'https://www.ea.com/games/example-series/example-game/buy/checkout?platform=EA-APP&edition=standard'],
    ]) {
        const h = harness(url, { headings: { [selector]: title } });
        assert.equal(await h.load('./source.ts').shouldInjectBottomBar(), true);
        assert.equal(h.requests.length, 1);
        assert.equal(h.requests[0].payload.title, title);
        assert.equal(h.requests[0].payload.url, expectedUrl);
    }
});

const eldoradoProductUrl = 'https://www.eldorado.gg/example-top-up/t/16';
const eldoradoProduct = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: 'Example TopUp',
    offers: { '@type': 'AggregateOffer', url: eldoradoProductUrl, lowPrice: '14.67554', priceCurrency: 'PLN' },
};

test('Eldorado sends Product.name and offers.url from JSON-LD instead of the marketing heading', async () => {
    const sourceUrl = `${eldoradoProductUrl}?te_v0=Europe&attribute_value_id=2400vbucks&utm_source=example#offers`;
    const h = harness(sourceUrl, {
        headings: { h1: 'Buy Example TopUp Cheap' },
        schemas: [eldoradoProduct],
    });
    h.elements.set('link[rel="canonical"]', { href: 'https://www.eldorado.gg/' });
    h.elements.set('meta[property="og:title"]', { content: 'Another marketing title' });

    assert.equal(await h.load('./source.ts').shouldInjectBottomBar(), true);
    assert.equal(h.requests.length, 1);
    assert.equal(h.requests[0].payload.title, 'Example TopUp');
    assert.equal(h.requests[0].payload.url, eldoradoProductUrl);
    assert.equal(h.requests[0].payload.sourceUrl, sourceUrl);
});

test('Eldorado skips lookups without complete JSON-LD for the current product', async () => {
    for (const schemas of [
        [],
        ['{invalid json'],
        [{ '@type': 'BreadcrumbList', name: 'Example TopUp', url: eldoradoProductUrl }],
        [{ ...eldoradoProduct, offers: undefined }],
        [{ ...eldoradoProduct, name: '  ' }],
        [{ ...eldoradoProduct, offers: { url: 'https://www.eldorado.gg/other-top-up/t/70' } }],
        [{ '@type': 'ItemList', itemListElement: [{ item: eldoradoProduct }] }],
    ]) {
        const h = harness(eldoradoProductUrl, { headings: { h1: 'Buy Example TopUp Cheap' }, schemas });
        assert.equal(await h.load('./source.ts').shouldInjectBottomBar(), false);
        assert.equal(h.requests.length, 0);
    }
});

test('Eldorado finds the matching offer in arrays and graphs despite other JSON-LD blocks', async () => {
    const h = harness(`${eldoradoProductUrl}?attribute_value_id=4500vbucks`, { schemas: [
        '{invalid json',
        [{ '@graph': [
            { ...eldoradoProduct, name: 'Unrelated product', offers: { url: '/other-top-up/t/70' } },
            { ...eldoradoProduct, '@type': ['Product'], name: '  Example TopUp  ', offers: [
                { url: '/other-top-up/t/70' },
                { url: '/example-top-up/t/16' },
            ] },
        ] }],
    ] });
    assert.equal(await h.load('./source.ts').shouldInjectBottomBar(), true);
    assert.equal(h.requests.length, 1);
    assert.equal(h.requests[0].payload.title, 'Example TopUp');
    assert.equal(h.requests[0].payload.url, eldoradoProductUrl);
});

test('Eldorado waits for JSON-LD and ignores stale product data after SPA navigation', async () => {
    const h = harness(eldoradoProductUrl, {
        headings: { h1: 'Buy Example TopUp Cheap' },
        onTimer: ({ scripts }) => {
            if (scripts.length === 0) scripts.push({ textContent: JSON.stringify(eldoradoProduct) });
        },
    });
    const integration = h.load('../integrations/eldorado/index.ts');
    assert.equal(integration.eldoradoPageRule.resolvePageStateKey(), null);
    assert.equal(await h.load('./source.ts').shouldInjectBottomBar(), true);
    assert.equal(h.requests[0].payload.title, 'Example TopUp');
    assert.equal(h.requests[0].payload.url, eldoradoProductUrl);
    assert.ok(integration.eldoradoPageRule.resolvePageStateKey());

    h.window.location.href = 'https://www.eldorado.gg/other-top-up/t/70';
    assert.equal(integration.eldoradoPageRule.resolvePageStateKey(), null);
    assert.equal(await h.load('./source.ts').shouldInjectBottomBar(), false);
    assert.equal(h.requests.length, 1);
});

test('Rockstar and Gameboost wait for their headings and skip lookups when they are missing', async () => {
    for (const [url, selector] of [
        ['https://store.rockstargames.com/game/buy-example-game', 'h1'],
        ['https://gameboost.com/example-game-00-123', 'h1'],
        ['https://gameboost.com/keys/cyberpunk-2077-gog-global', 'h1'],
        ['https://gameboost.com/fortnite/v-bucks?', 'h1'],
        ['https://gameboost.com/gift-cards/playstation/poland/200-pln', 'h1'],
    ]) {
        const h = harness(url, {
            headings: { [selector]: '  ' },
            buttons: url.includes('gameboost.com') ? [{ textContent: 'Buy Now · €5,71' }] : [],
        });
        h.elements.set('meta[property="og:title"]', { content: 'A stale metadata title' });
        const source = h.load('./source.ts');
        assert.equal(await source.shouldInjectBottomBar(), false);
        assert.equal(h.requests.length, 0);

        h.window.setTimeout = (callback) => {
            h.elements.set(selector, { textContent: 'Example Game' });
            queueMicrotask(callback);
        };
        assert.equal(await source.shouldInjectBottomBar(), true);
        assert.equal(h.requests.length, 1);
        assert.equal(h.requests[0].payload.title, 'Example Game');
        assert.equal(h.requests[0].payload.url, url);
        assert.equal(h.requests[0].payload.sourceUrl, url);
    }
});

test('Gameboost requires a Buy Now button and sends the full h1 on an arbitrary path', async () => {
    const url = 'https://gameboost.com/gta-5-online/money-boost/offer?currency=EUR#details';
    const title = '[Rockstar] 30M Pure Cash + 50 RP Level | Steam/Epic/Rockstar [Legacy/Enhanced] GTA 5 Online | Money Boost and Level Boost';
    let showBuyButton = false;
    const h = harness(url, {
        headings: { h1: `  ${title}  ` },
        buttons: [{ textContent: 'Chat with seller' }],
        onTimer: ({ buttons }) => {
            if (showBuyButton && buttons.length === 1) buttons.push({ textContent: '  buy\n now · €5,71  ' });
        },
    });
    h.links.push({ textContent: 'Buy Now' });
    const source = h.load('./source.ts');
    const { gameboostPageRule } = h.load('../integrations/gameboost/index.ts');

    assert.equal(gameboostPageRule.resolvePageStateKey(), null);
    assert.equal(await source.shouldInjectBottomBar(), false);
    assert.equal(h.requests.length, 0);

    showBuyButton = true;
    assert.equal(await source.shouldInjectBottomBar(), true);
    assert.equal(h.requests.length, 1);
    assert.equal(h.requests[0].payload.title, title);
    assert.equal(h.requests[0].payload.url, url);
    assert.equal(h.requests[0].payload.sourceUrl, url);
    assert.equal(gameboostPageRule.resolvePageStateKey(), title);

    h.buttons.pop();
    assert.equal(gameboostPageRule.resolvePageStateKey(), null);
});

test('Twitch waits for the IGDB link and strips tracking without altering the source URL', async () => {
    const h = harness('https://www.twitch.tv/directory/category/example-game', {
        onTimer: ({ links }) => links.push({ getAttribute: () => 'https://www.igdb.com/games/example-game/?utm_source=Twitch#about' }),
    });
    const integration = h.load('../integrations/twitch/index.ts');
    assert.equal(integration.twitchPageRule.resolvePageStateKey(), null);
    assert.equal(await integration.resolveTwitchRequestUrl(), 'https://www.igdb.com/games/example-game/');
    assert.equal(integration.twitchPageRule.resolvePageStateKey(), 'https://www.igdb.com/games/example-game/');
    assert.equal(h.window.location.href, 'https://www.twitch.tv/directory/category/example-game');
});

test('the Example Game lookup sends the IGDB game URL published by Twitch', async () => {
    const categoryUrl = 'https://www.twitch.tv/directory/category/example-game';
    const gameUrl = 'https://www.igdb.com/games/example-game-enhanced--1/';
    const h = harness(categoryUrl, {
        headings: { h1: 'Example Game' },
        onTimer: ({ links }) => links.push({
            getAttribute: () => `${gameUrl}?utm_source=Twitch&utm_campaign=igdb_category_link`,
        }),
    });

    assert.equal(await h.load('./source.ts').shouldInjectBottomBar(), true);
    assert.equal(h.requests.length, 1);
    assert.equal(h.requests[0].payload.url, gameUrl);
    assert.equal(h.requests[0].payload.sourceUrl, categoryUrl);
    assert.equal(h.requests[0].payload.title, 'Example Game');
});

test('Twitch skips the lookup without a valid IGDB link and can retry when it arrives', async () => {
    const h = harness('https://www.twitch.tv/directory/category/example-game', {
        headings: { h1: 'Example Game' },
    });
    h.links.push(...['https://igdb.com.evil.example/games/example-game', 'https://www.igdb.com/companies/twitch']
        .map((url) => ({ getAttribute: () => url })));
    const integration = h.load('../integrations/twitch/index.ts');
    const source = h.load('./source.ts');
    assert.equal(await source.shouldInjectBottomBar(), false);
    assert.equal(h.requests.length, 0);
    assert.equal(integration.twitchPageRule.resolvePageStateKey(), null);

    const gameUrl = 'https://www.igdb.com/games/example-game';
    h.links.push({ getAttribute: () => gameUrl });
    assert.equal(integration.twitchPageRule.resolvePageStateKey(), gameUrl);
    assert.equal(await source.shouldInjectBottomBar(), true);
    assert.equal(h.requests.length, 1);
    assert.equal(h.requests[0].payload.url, gameUrl);
});

test('Barter.vg and IGDB still use their page URL when store links are missing', async () => {
    const barterUrl = 'https://barter.vg/i/12345/';
    const barter = harness(barterUrl, { headings: { 'h1[itemprop="name"]': 'Example Game' } });
    assert.equal(await barter.load('./source.ts').shouldInjectBottomBar(), true);
    assert.equal(barter.requests.length, 1);
    assert.equal(barter.requests[0].payload.url, barterUrl);

    const igdbUrl = 'https://www.igdb.com/games/example-game-enhanced--1/';
    const igdb = harness(igdbUrl, { headings: { h1: 'Example Game Enhanced' } });
    assert.equal(await igdb.load('./source.ts').shouldInjectBottomBar(), true);
    assert.equal(igdb.requests.length, 1);
    assert.deepEqual([...igdb.requests[0].payload.urls], [igdbUrl]);
});

test('GameStop waits for a stable product condition and ignores unrelated mutations', () => {
    const h = harness('https://www.gamestop.com/video-games/products/example/123.html');
    const conditionSelector = '[data-attr="condition"] .condition-attribute-card.selected[data-attr-value]';
    let condition = 'New';
    h.elements.set(conditionSelector, { getAttribute: () => condition });

    let now = 0;
    let nextTimer = 0;
    let notifyMutation;
    const timers = new Map();
    const lookups = [];
    const { resolveBottomBarPageStateKey } = h.load('../integrations');
    vm.runInNewContext(compile(new URL('../src/bar/js/bottom-bar.js', import.meta.url)), {
        exports: {},
        window: {
            location: h.window.location,
            addEventListener() {},
            setInterval() {},
            setTimeout(callback, delay) {
                const id = ++nextTimer;
                timers.set(id, { callback, due: now + delay });
                return id;
            },
            clearTimeout(id) { timers.delete(id); },
        },
        history: {},
        document: { ...h.document, readyState: 'complete', documentElement: {}, getElementById: () => null },
        MutationObserver: class {
            constructor(callback) { notifyMutation = callback; }
            observe() {}
        },
        require: (name) => ({
            './source.ts': {
                isCurrentHostExcludedByPreferences: async () => false,
                isSupportedProductPage: source.isSupportedProductPage,
                shouldInjectBottomBar: async () => {
                    lookups.push({ condition, now });
                    return false;
                },
            },
            '../integrations': { resolveBottomBarPageStateKey },
            'webextension-polyfill': { default: { runtime: { sendMessage: async () => ({ ok: true }) } } },
            '../../utils/i18n.ts': {},
        })[name],
    });

    function advanceTo(time) {
        for (const [id, { callback, due }] of timers) {
            if (due <= time) {
                timers.delete(id);
                now = due;
                callback();
            }
        }
        now = time;
    }

    condition = 'Digital';
    notifyMutation();
    advanceTo(100);
    condition = 'New';
    notifyMutation();
    advanceTo(125);
    condition = 'Digital';
    notifyMutation();

    for (const time of [150, 190, 230, 274]) {
        advanceTo(time);
        notifyMutation();
    }
    assert.deepEqual(lookups, [{ condition: 'New', now: 0 }]);
    advanceTo(275);
    assert.deepEqual(lookups, [{ condition: 'New', now: 0 }, { condition: 'Digital', now: 275 }]);
});

test('navigation while waiting for Twitch metadata never sends the stale game lookup', async () => {
    const originalUrl = 'https://www.twitch.tv/directory/category/example-game';
    const h = harness(originalUrl, { headings: { h1: 'Example Game' },
        onTimer: ({ window }) => { window.location.href = 'https://www.twitch.tv/directory'; },
    });
    const shouldShow = await h.load('./source.ts').shouldInjectBottomBar();
    assert.equal(shouldShow, false);
    assert.equal(h.requests.length, 0);
});
