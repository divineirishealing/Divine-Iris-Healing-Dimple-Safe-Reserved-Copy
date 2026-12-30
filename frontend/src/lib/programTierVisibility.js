/**
 * Per-tier visibility on the public website (homepage, program page, enroll, Sacred Home dashboard).
 * Catalog tier indices are unchanged — hidden tiers stay in DB for admin and payment-link URLs (?tier=).
 */

export function isTierVisibleOnWebsite(tier) {
  return tier?.visible_on_website !== false;
}

/** @returns {{ tier: object, catalogIndex: number }[]} */
export function websiteVisibleTierEntries(program) {
  return (program?.duration_tiers || [])
    .map((tier, catalogIndex) => ({ tier, catalogIndex }))
    .filter(({ tier }) => isTierVisibleOnWebsite(tier));
}

export function countWebsiteVisibleTiers(program) {
  return websiteVisibleTierEntries(program).length;
}

export function firstWebsiteVisibleTierIndex(program) {
  const entries = websiteVisibleTierEntries(program);
  return entries.length ? entries[0].catalogIndex : 0;
}

export function isValidWebsiteTierSelection(program, catalogIndex) {
  const tiers = program?.duration_tiers || [];
  if (catalogIndex == null || catalogIndex < 0 || catalogIndex >= tiers.length) return false;
  return isTierVisibleOnWebsite(tiers[catalogIndex]);
}

/** Dashboard / enroll UI: map stale or hidden catalog indices to a website-visible tier. */
export function normalizeWebsiteVisibleTierIndex(program, catalogIndex) {
  const tiers = program?.duration_tiers || [];
  if (!tiers.length) return 0;
  if (isValidWebsiteTierSelection(program, catalogIndex)) return catalogIndex;
  return firstWebsiteVisibleTierIndex(program);
}

/** Enroll / program page: default to first visible tier; ?tier=N still works for payment links. */
export function resolveEnrollTierIndex(program, tierParam) {
  if (tierParam == null || tierParam === '') {
    return firstWebsiteVisibleTierIndex(program);
  }
  const n = parseInt(tierParam, 10);
  if (Number.isNaN(n) || n < 0) {
    return firstWebsiteVisibleTierIndex(program);
  }
  const tiers = program?.duration_tiers || [];
  if (n >= tiers.length) {
    return firstWebsiteVisibleTierIndex(program);
  }
  return n;
}

export function programHasWebsiteVisibleTiers(program) {
  return countWebsiteVisibleTiers(program) > 0;
}

/** Pricing Hub / portal: list & offer prices on duration_tiers (flagship + upcoming). */
export function programUsesCatalogDurationTiers(program) {
  const tiers = program?.duration_tiers || program?.durationTiers || [];
  const isFlagship = !!(program?.is_flagship || program?.isFlagship);
  const isUpcoming = !!(program?.is_upcoming || program?.isUpcoming);
  return tiers.length > 0 && (isFlagship || isUpcoming);
}

/** Divine Cart line shape (camelCase) → catalog tier flags for pricing. */
export function programUsesCatalogDurationTiersFromCartItem(item) {
  if (!item) return false;
  return programUsesCatalogDurationTiers({
    is_flagship: item.isFlagship,
    is_upcoming: item.isUpcoming,
    duration_tiers: item.durationTiers,
  });
}

/**
 * Tier index for homepage card pricing. Flagship prices usually live on duration_tiers;
 * if every tier is "hidden on website", fall back to catalog tier 0 instead of program-level $0 → "FREE".
 */
export function resolveCardPricingTierIndex(program, selectedWebsiteTier, hasWebsiteVisibleTiers) {
  if (hasWebsiteVisibleTiers) return selectedWebsiteTier;
  const tiered =
    (program?.is_flagship || program?.is_upcoming)
    && (program.duration_tiers?.length || 0) > 0;
  if (tiered) {
    return 0;
  }
  return null;
}
