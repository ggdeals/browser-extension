import type { DomainPageRule } from '../types';

export const resolveGamesealTitle = (): string | null => {
    const heading = document.querySelector('h1.product-detail-name') as HTMLHeadingElement | null;
    const title = heading?.textContent?.trim();
    return title && title.length > 0 ? title : null;
};

export const gamesealPageRule: DomainPageRule = {
    domain: 'gameseal.com',
    resolvePageStateKey: resolveGamesealTitle,
    resolveTitle: resolveGamesealTitle,
    resolveRequestUrl: () => window.location.href,
    titleResolveRetryMs: 3000,
};
