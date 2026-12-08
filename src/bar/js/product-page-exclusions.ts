// These routes appeared in extension misses but do not identify a single game.
// Keep exclusions domain-specific: a category name may be a valid game slug elsewhere.
const NON_PRODUCT_PATH_RULES: Record<string, readonly RegExp[]> = {
    'gamebillet.com': [
        /^\/(?:cart|checkout|customer|login|register|registerresult|passwordrecovery|search|hotdeals|allproducts|bestsellers|preorders|conditions-of-use|terms-and-conditions-of-use|privacy-policy|about-us|refund-policy|affiliate-terms-and-conditions|developers|streamers|earn-with-us|gamebillet-wallet-funds)(?:\/|$)/i,
        /^\/(?:payment[^/]*|activating-your-[^/]+-keys)(?:\/|$)/i,
    ],
    'loaded.com': [
        /^\/(?:[a-z]{2}_[a-z]{2}\/)?(?:wishlist|checkout|customer|catalogsearch|search|pc|nintendo|xbox-live|playstation|gift-cards|cdkeys-deals|flash-sale|promotion-terms|black-friday-sale|latest-games|gta-vi|koins-frequently-asked-questions|about-koins|koins-terms-conditions|explore|legit)(?:\/|$)/i,
    ],
    'keycense.com': [
        /^\/(?:cart|checkout|login|register|products|search|account|about-us|verify-email|reset-password|forgot-password|back-to-school)(?:\/|$)/i,
    ],
    'newegg.com': [/^\/p\/pl(?:\/|$)/i], // /p/pl is the product listing page, not a single product
    'gameseal.com': [
        /^\/[a-z]{2}\/?$/i,
        /^\/(?:[a-z]{2}\/)?(?:search|cart|checkout|account|login|register|cheap-games|seal-pass|subskrypcja-sealpass|steam|steam-account|steam-gift|xbox|playstation|software|games|giveaway|lifetime-guarantee-service|direct-game-top-ups|bezposrednie-doladowania-do-gier|mystery-keys|best-selling-gift-cards|grand-theft-auto|call-of-duty|google-gemini|karty-podarunkowe|[^/]+-activation-guide)(?:\/|$)/i,
        /(?:^|\/)[^/]*-mystery-steam-key(?:-|\/|$)/i,
    ],
    'xbox.com': [
        /^\/[a-z]{2}-[a-z]{2}\/games\/(?:browse|backward-compatibility|xbox-play-anywhere|ea-play|free-to-play)(?:\/|$)/i,
    ],
    'gry-online.pl': [/^\/gry\/(?:daty-premier(?:\/|$)|seria-)/i],
    'igdb.com': [/^\/games\/coming_soon(?:\/|$)/i],
    'twitch.tv': [
        /^\/directory\/category\/(?:just-chatting|asmr|irl|art|music|sports(?:-1)?|software-and-game-development|pools-hot-tubs-and-beaches|makers-and-crafting|food-and-drink|talk-shows-and-podcasts|special-events|travel-and-outdoors|science-and-technology)(?:\/|$)/i,
    ],
    'ea.com': [
        /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?games\/(?:library|coming-soon|free-games)(?:\/|$)/i,
        /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?games\/[^/]+\/[^/]+\/(?:news|event|events|store|challenges|characters-hub|system-requirements|companion)(?:\/|$)/i,
        /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?games\/[^/]+\/(?:ratings|fc-pro|battlefield-labs)(?:\/|$)/i,
        /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?games\/battlefield\/?$/i,
    ],
    'g2a.com': [/(?:^|\/|-)random-(?:[^/]*-)?\d+-keys?(?:-|\/|$)/i],
    'kinguin.net': [/(?:^|\/|-)mystery-(?:pc-|steam-|key(?:-|\/|$))/i, /\/[^/]*ultimate-random-key(?:\/|$)/i],
    'eneba.com': [/(?:^|\/)(?:steam|xbox)-\d+-random-(?:steam|xbox)-key(?:-|\/|$)/i],
};

export function isExcludedProductPageUrl(value: string): boolean {
    try {
        const url = new URL(value);
        const hostname = url.hostname.toLowerCase().replace(/^www\./, '');
        return (NON_PRODUCT_PATH_RULES[hostname] ?? []).some((rule) => rule.test(url.pathname));
    } catch {
        return true;
    }
}
