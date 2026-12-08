import type { DomainPageRule } from '../types';
import { getLdJsonProductNodes, normalizeLdJsonUrlForComparison, type LdJsonObject } from '../../js/product-ld-json-helpers';

function normalizeText(value: unknown): string | null {
    if (typeof value !== 'string') {
        return null;
    }

    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
}

function getCurrentEldoradoIdentity(): { title: string | null; requestUrl: string } | null {
    const currentUrl = normalizeLdJsonUrlForComparison(window.location.href);

    for (const product of getLdJsonProductNodes()) {
        const offers = Array.isArray(product.offers) ? product.offers : [product.offers];
        for (const offer of offers) {
            if (!offer || typeof offer !== 'object' || Array.isArray(offer)) {
                continue;
            }

            const offerUrl = normalizeText((offer as LdJsonObject).url);
            if (offerUrl && normalizeLdJsonUrlForComparison(offerUrl) === currentUrl) {
                return {
                    title: normalizeText(product.name),
                    requestUrl: new URL(offerUrl, window.location.href).href,
                };
            }
        }
    }

    return null;
}

export const resolveEldoradoTitle = (): string | null => getCurrentEldoradoIdentity()?.title ?? null;

export async function resolveEldoradoRequestUrl(): Promise<string | null> {
    const pageUrl = window.location.href;
    const startedAt = Date.now();
    let identity = getCurrentEldoradoIdentity();
    // JSON-LD may arrive after the initial page render.
    while (!identity && Date.now() - startedAt < 3000 && window.location.href === pageUrl) {
        await new Promise<void>((resolve) => window.setTimeout(resolve, 120));
        identity = getCurrentEldoradoIdentity();
    }
    return window.location.href === pageUrl ? identity?.requestUrl ?? null : null;
}

export const eldoradoPageRule: DomainPageRule = {
    domain: 'eldorado.gg',
    resolvePageStateKey: () => {
        const identity = getCurrentEldoradoIdentity();
        return identity ? JSON.stringify(identity) : null;
    },
    resolveTitle: resolveEldoradoTitle,
    resolveRequestUrl: resolveEldoradoRequestUrl,
    fallbackToPageUrl: false,
    titleResolveRetryMs: 3000,
};
