import type { DomainPageRule } from '../types';

function normalizeText(value: string | null | undefined): string | null {
    if (typeof value !== 'string') {
        return null;
    }

    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
}

export function resolveTwitchTitle(): string | null {
    const heading = document.querySelector<HTMLHeadingElement>('h1');
    return normalizeText(heading?.textContent);
}

function normalizeIgdbUrl(value: string | null): string | null {
    if (!value) {
        return null;
    }

    try {
        const url = new URL(value, window.location.href);
        const hostname = url.hostname.toLowerCase().replace(/^www\./, '');
        const isIgdbUrl = hostname === 'igdb.com' && /^\/games\/[^/]+\/?$/i.test(url.pathname);

        if (url.protocol !== 'https:' || !isIgdbUrl) {
            return null;
        }

        url.hash = '';
        url.search = '';
        return url.href;
    } catch {
        return null;
    }
}

function findIgdbLink(): string | null {
    const links = document.querySelectorAll<HTMLAnchorElement>('a[href*="igdb.com"]');

    for (const link of links) {
        const igdbUrl = normalizeIgdbUrl(link.getAttribute('href'));
        if (igdbUrl) {
            return igdbUrl;
        }
    }

    return null;
}

export async function resolveTwitchRequestUrl(): Promise<string | null> {
    const pageUrl = window.location.href;
    const startedAt = Date.now();
    let igdbUrl = findIgdbLink();
    // Wait briefly for the link. The page-state watcher retries if it appears later.
    while (!igdbUrl && Date.now() - startedAt < 3000 && window.location.href === pageUrl) {
        await new Promise<void>((resolve) => window.setTimeout(resolve, 120));
        igdbUrl = findIgdbLink();
    }
    return window.location.href === pageUrl ? igdbUrl : null;
}

export const twitchPageRule: DomainPageRule = {
    domain: 'twitch.tv',
    resolvePageStateKey: findIgdbLink,
    resolveTitle: resolveTwitchTitle,
    resolveRequestUrl: resolveTwitchRequestUrl,
    fallbackToPageUrl: false,
    titleResolveRetryMs: 5000,
};
