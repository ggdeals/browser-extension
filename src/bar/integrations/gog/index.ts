import type { DomainPageRule } from '../types';

export const resolveGogTitle = (): string | null => {
    const title = document.querySelector('h1.productcard-basics__title')?.textContent?.trim();
    return title || null;
};

export const gogPageRule: DomainPageRule = {
    domain: 'gog.com',
    resolveTitle: resolveGogTitle,
    resolveRequestUrl: () => window.location.href,
    titleResolveRetryMs: 3000,
};
