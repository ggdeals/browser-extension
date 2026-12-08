import type { DomainPageRule } from '../types';

export const resolveGameBilletTitle = (): string | null => {
    const title = document.querySelector('h1.product-title-big')?.textContent?.trim();
    return title || null;
};

export const gameBilletPageRule: DomainPageRule = {
    domain: 'gamebillet.com',
    resolveTitle: resolveGameBilletTitle,
    resolveRequestUrl: () => window.location.href,
    titleResolveRetryMs: 3000,
};
