import type { DomainPageEligibility, DomainPageRule } from '../types';

type Breadcrumb = { name?: string; '@id'?: string; url?: string };

function collectBreadcrumbs(value: unknown): Breadcrumb[] {
    if (Array.isArray(value)) {
        return value.flatMap(collectBreadcrumbs);
    }
    if (!value || typeof value !== 'object') {
        return [];
    }

    const node = value as Record<string, unknown>;
    if (node['@type'] === 'BreadcrumbList' && Array.isArray(node.itemListElement)) {
        return node.itemListElement.flatMap((entry) => {
            if (!entry || typeof entry !== 'object') {
                return [];
            }
            const item = (entry as Record<string, unknown>).item;
            return item && typeof item === 'object' ? [item as Breadcrumb] : [];
        });
    }
    return Array.isArray(node['@graph']) ? collectBreadcrumbs(node['@graph']) : [];
}

export const resolveNeweggPageEligibility = (): DomainPageEligibility => {
    const breadcrumbs = Array.from(document.querySelectorAll('script[type="application/ld+json"]'))
        .flatMap((script) => {
            try {
                return collectBreadcrumbs(JSON.parse(script.textContent ?? ''));
            } catch {
                return [];
            }
        });

    if (breadcrumbs.length === 0) {
        return { status: 'unknown', reason: 'Newegg product breadcrumbs are not available yet' };
    }

    // Inspect the product's breadcrumbs, not the site-wide navigation, which
    // contains game categories even on hardware pages.
    const gamingCategory = breadcrumbs.some((item) => {
        const url = item['@id'] ?? item.url ?? '';
        return /\/(?:Category\/ID-377|SubCategory\/ID-(?:438|3190))(?:[/?#]|$)/i.test(url)
            || /^(?:(?:digital|downloadable|video|pc|xbox(?:\s+(?:one|360|series\s+x\|s))?|playstation(?:\s+[1-5])?|nintendo(?:\s+switch)?)\s+games|gaming\s+gift\s+cards)$/i.test(item.name ?? '');
    });

    return {
        status: gamingCategory ? 'eligible' : 'ineligible',
        reason: gamingCategory ? 'Newegg game or gaming gift card category' : 'Newegg product is outside game categories',
        evidence: breadcrumbs.map((item) => item.name ?? '').filter(Boolean),
    };
};

function normalizeText(value: string | null | undefined): string | null {
    if (typeof value !== 'string') {
        return null;
    }

    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
}

export const resolveNeweggTitle = (): string | null => {
    const productHeading = document.querySelector('h1.product-title') as HTMLHeadingElement | null;
    const productTitle = normalizeText(productHeading?.textContent);
    if (productTitle) {
        return productTitle;
    }

    const heading = document.querySelector('h1') as HTMLHeadingElement | null;
    return normalizeText(heading?.textContent);
};

export const neweggPageRule: DomainPageRule = {
    domain: 'newegg.com',
    resolvePageEligibility: resolveNeweggPageEligibility,
    resolveTitle: resolveNeweggTitle,
    resolveRequestUrl: () => window.location.href,
    titleResolveRetryMs: 5000,
    eligibilityResolveRetryMs: 3000,
};
