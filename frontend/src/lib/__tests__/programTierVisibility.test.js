import {
  websiteVisibleTierEntries,
  firstWebsiteVisibleTierIndex,
  isValidWebsiteTierSelection,
  normalizeWebsiteVisibleTierIndex,
  resolveEnrollTierIndex,
  countWebsiteVisibleTiers,
  programHasWebsiteVisibleTiers,
  resolveCardPricingTierIndex,
  programUsesCatalogDurationTiersFromCartItem,
} from '../programTierVisibility';
import { normalizeCartProgramTier } from '../../context/CartContext';

const awrp = {
  is_flagship: true,
  duration_tiers: [
    { label: '1 Month', visible_on_website: true },
    { label: '2 Months', visible_on_website: true },
    { label: '3 Months', visible_on_website: false },
    { label: '1 Year', visible_on_website: true },
  ],
};

describe('programTierVisibility', () => {
  it('filters hidden tiers for website display', () => {
    expect(countWebsiteVisibleTiers(awrp)).toBe(3);
    expect(websiteVisibleTierEntries(awrp).map((e) => e.catalogIndex)).toEqual([0, 1, 3]);
  });

  it('defaults enroll tier to first visible', () => {
    expect(firstWebsiteVisibleTierIndex(awrp)).toBe(0);
    expect(resolveEnrollTierIndex(awrp, null)).toBe(0);
    expect(resolveEnrollTierIndex(awrp, '')).toBe(0);
  });

  it('allows hidden tier from payment link ?tier=', () => {
    expect(resolveEnrollTierIndex(awrp, '2')).toBe(2);
  });

  it('rejects invalid website selection', () => {
    expect(isValidWebsiteTierSelection(awrp, 2)).toBe(false);
    expect(isValidWebsiteTierSelection(awrp, 1)).toBe(true);
  });

  it('normalizes hidden catalog indices to first visible tier', () => {
    expect(normalizeWebsiteVisibleTierIndex(awrp, 2)).toBe(0);
    expect(normalizeWebsiteVisibleTierIndex(awrp, 1)).toBe(1);
  });

  it('falls back to catalog tier 0 for card pricing when all tiers hidden on website', () => {
    const allHidden = {
      is_flagship: true,
      duration_tiers: [
        { label: '1 Month', visible_on_website: false },
        { label: '3 Months', visible_on_website: false },
      ],
    };
    expect(resolveCardPricingTierIndex(allHidden, 0, false)).toBe(0);
    expect(resolveCardPricingTierIndex(awrp, 1, true)).toBe(1);
  });

  it('treats upcoming programs with visible tiers as tier-priced on cards', () => {
    const upcoming = {
      is_upcoming: true,
      is_flagship: false,
      duration_tiers: [{ label: 'Full program', visible_on_website: true, price_inr: 4999 }],
    };
    expect(programHasWebsiteVisibleTiers(upcoming)).toBe(true);
    expect(resolveCardPricingTierIndex(upcoming, 0, true)).toBe(0);
  });

  it('keeps 3-month tier index for upcoming Divine Cart lines', () => {
    const upcoming = {
      is_upcoming: true,
      duration_tiers: [
        { label: '1 Month', price_inr: 6000 },
        { label: '3 Months', price_inr: 15000 },
      ],
    };
    expect(normalizeCartProgramTier(upcoming, 1)).toBe(1);
    expect(
      programUsesCatalogDurationTiersFromCartItem({
        isUpcoming: true,
        isFlagship: false,
        durationTiers: upcoming.duration_tiers,
      }),
    ).toBe(true);
  });
});
