import type { DomainPageEligibility, DomainPageRule } from '../types';
import { getCurrentPageLdJsonProduct, normalizeLdJsonUrlForComparison } from '../../js/product-ld-json-helpers';

export const resolveLoadedPageEligibility = (): DomainPageEligibility => ({
    status: getCurrentPageLdJsonProduct() ? 'eligible' : 'unknown',
    reason: 'Loaded requires Product LD+JSON matching the current URL',
});

export const resolveLoadedTitle = (): string | null => {
    const heading = document.querySelector('h1') as HTMLHeadingElement | null;
    const title = heading?.textContent?.trim();
    return title && title.length > 0 ? title : null;
};

export const loadedPageRule: DomainPageRule = {
    domain: 'loaded.com',
    resolvePageEligibility: resolveLoadedPageEligibility,
    resolvePageStateKey: () => normalizeLdJsonUrlForComparison(getCurrentPageLdJsonProduct()?.url),
    resolveTitle: resolveLoadedTitle,
    resolveRequestUrl: () => window.location.href,
    titleResolveRetryMs: 3000,
    eligibilityResolveRetryMs: 3000,
};
