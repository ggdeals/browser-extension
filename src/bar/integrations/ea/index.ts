import type { DomainPageRule } from '../types';

export const resolveEaTitle = (): string | null => {
    const title = document.querySelector('h1')?.textContent?.trim();
    return title || null;
};

export const eaPageRule: DomainPageRule = {
    domain: 'ea.com',
    resolveTitle: resolveEaTitle,
    resolveRequestUrl: () => window.location.href,
    titleResolveRetryMs: 3000,
};
