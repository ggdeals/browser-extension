import type { DomainPageEligibility, DomainPageRule } from '../types';

function normalizeText(value: string | null | undefined): string | null {
    if (typeof value !== 'string') {
        return null;
    }

    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
}

export const resolveGameboostTitle = (): string | null => {
    const heading = document.querySelector('h1') as HTMLHeadingElement | null;
    return normalizeText(heading?.textContent);
};

export const resolveGameboostPageEligibility = (): DomainPageEligibility => ({
    status: Array.from(document.querySelectorAll('button')).some((button) =>
        /^buy\s+now\b/i.test(normalizeText(button.textContent) ?? ''),
    ) ? 'eligible' : 'unknown',
    reason: 'GameBoost requires a Buy Now button',
});

export const gameboostPageRule: DomainPageRule = {
    domain: 'gameboost.com',
    resolvePageEligibility: resolveGameboostPageEligibility,
    resolvePageStateKey: () => resolveGameboostPageEligibility().status === 'eligible' ? resolveGameboostTitle() : null,
    resolveTitle: resolveGameboostTitle,
    resolveRequestUrl: () => window.location.href,
    eligibilityResolveRetryMs: 3000,
    titleResolveRetryMs: 3000,
};
