import assert from 'node:assert/strict';
import { test } from 'node:test';
import { harness } from './helpers/bar-harness.mjs';

// These URLs are parser inputs; they do not need to exist as live store pages.
const source = harness('https://www.loaded.com/').load('./source.ts');

test('routing excludes utility, listing and random-key paths', () => {
    const rejected = [
        'https://www.gamebillet.com/cart',
        'https://www.gamebillet.com/login?ReturnUrl=%2fcart',
        'https://www.gamebillet.com/customer/games',
        'https://www.gamebillet.com/PaymentStripeCheckOut02/Completed?orderId=example',
        'https://www.gamebillet.com/search?adv=true&q=&drm=74',
        'https://www.gamebillet.com/hotdeals?pagenumber=2',
        'https://www.gamebillet.com/registerresult/1',
        'https://www.loaded.com/pl_pl/wishlist/',
        'https://www.loaded.com/es_es/black-friday-sale?currency=EUR',
        'https://www.loaded.com/latest-games',
        'https://www.loaded.com/pc',
        'https://www.keycense.com/cart',
        'https://www.keycense.com/checkout',
        'https://www.keycense.com/login?destination=%2Fcheckout',
        'https://www.keycense.com/register',
        'https://www.keycense.com/verify-email?oobCode=example',
        'https://www.newegg.com/p/pl?d=ssd',
        'https://gameseal.com/pl/',
        'https://gameseal.com/search?search=crimson+desert',
        'https://gameseal.com/fr/mystery-keys/',
        'https://gameseal.com/steam-activation-guide',
        'https://www.xbox.com/en-US/games/browse?PlayWith=XboxPlayAnywhere',
        'https://www.xbox.com/pl-pl/games/backward-compatibility',
        'https://www.xbox.com/pt-BR/games/xbox-play-anywhere',
        'https://www.gry-online.pl/gry/daty-premier/pc/',
        'https://www.gry-online.pl/gry/seria-call-of-duty/z81af',
        'https://www.igdb.com/games/coming_soon',
        'https://www.twitch.tv/directory/category/just-chatting?sort=VIEWER_COUNT',
        'https://www.twitch.tv/directory/category/asmr',
        'https://www.twitch.tv/directory/category/software-and-game-development',
        'https://www.ea.com/games/library',
        'https://www.ea.com/games/battlefield/battlefield-6/news/update-2',
        'https://www.ea.com/games/the-sims/the-sims-4/store',
        'https://www.ea.com/games/nhl/ratings',
        'https://www.ea.com/games/battlefield',
        'https://www.g2a.com/grand-random-1-key-steam-key-global-i10000338585002',
        'https://www.g2a.com/es/aaa-random-5-keys-pc-steam-key-global-i10000504286003',
        'https://www.kinguin.net/category/16262/1-x-premium-mystery-pc-steam-cd-key',
        'https://www.eneba.com/latam/steam-1-random-steam-key-hidden-gem-steam-key-global',
        'https://gameseal.com/1x-goty-mystery-steam-key',
    ];
    for (const url of rejected) assert.equal(source.isSupportedProductPage(url), false, url);
});

test('routing accepts product path patterns, locales and query strings', () => {
    const supported = [
        'https://www.twitch.tv/directory/category/world-of-warcraft?filter=drops',
        'https://store.steampowered.com/app/4003800/',
        'https://www.gry-online.pl/gry/grand-theft-auto-vi/zd4e0d',
        'https://www.newegg.com/atelier-ryza-2/p/N82E16832959156?Item=N82E16832959156',
        'https://www.loaded.com/pt_pt/metro-2039-pc-steam-latam?utm_source=example#offers',
        'https://www.gog.com/en/game/painkiller_rtx',
        'https://www.gamebillet.com/the-world-with-hackgu-last-recode?affiliate=example',
        'https://www.xbox.com/en-US/games/grand-theft-auto-vi',
        'https://www.igdb.com/games/tomb-raider-i-star-ii-star-iii-remastered/',
        'https://www.g2a.com/lost-in-random-pc-steam-key-global-i10000265989001',
        'https://www.metacritic.com/game/slay-the-spire-2/critic-reviews/?platform=pc',
        'https://gameseal.com/pl/the-forest-pc-steam-account-global',
        'https://store.epicgames.com/p/chants-of-sennaar-android-681b80',
        'https://www.kinguin.net/category/123/mystery-case-files-pc-steam-cd-key',
        'https://www.eldorado.gg/fortnite-vbucks/t/16?attribute_value_id=4500vbucks',
        'https://www.eneba.com/latam/steam-celeste-steam-key-global',
        'https://www.keycense.com/terminator-dark-fate-defiance-row-2-steam',
        'https://www.ea.com/games/battlefield/battlefield-6/buy',
        'https://isthereanydeal.com/game/kingdom-come-deliverance-ii-royal-edition/info/',
        'https://howlongtobeat.com/game/10035',
    ];
    for (const url of supported) assert.equal(source.isSupportedProductPage(url), true, url);
    assert.equal(source.isSupportedProductPage('https://www.loaded.com/wishlist-pc-steam'), true);
    assert.equal(source.isSupportedProductPage('https://www.ea.com/games/battlefield/battlefield-6/buy/checkout?platform=EA-APP&edition=standard'), true);
    assert.equal(source.isSupportedProductPage('https://www.ea.com/games/the-sims/the-sims-4/buy/addon/life-and-death'), true);
});

test('Gameboost routing accepts any slug and nested path for DOM eligibility checks', () => {
    for (const url of [
        'https://gameboost.com/any-slug',
        'https://www.gameboost.com/any-slug/nested/offer/?currency=PLN#details',
        'https://gameboost.com/keys?search=cyberpunk',
        'https://gameboost.com/fortnite/accounts',
        'https://gameboost.com/gift-cards/playstation/poland/200-pln/checkout',
    ]) assert.equal(source.isSupportedProductPage(url), true, url);
    for (const url of [
        'https://gameboost.com/',
        'https://gameboost.com/?search=cyberpunk#offers',
        'https://gameboost.com.evil.example/any-slug',
    ]) assert.equal(source.isSupportedProductPage(url), false, url);
});

