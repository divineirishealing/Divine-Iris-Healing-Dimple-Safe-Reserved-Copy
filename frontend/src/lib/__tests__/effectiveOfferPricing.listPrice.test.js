import { getProgramListPrice, resolveProgramOffer } from '../effectiveOfferPricing';

describe('getProgramListPrice', () => {
  it('reads tier INR for upcoming programs when program-level price is 0', () => {
    const program = {
      is_upcoming: true,
      price_inr: 0,
      duration_tiers: [{ label: '1 Month', price_inr: 21000, offer_price_inr: 15000 }],
    };
    expect(getProgramListPrice(program, null, 'inr')).toBe(21000);
    expect(resolveProgramOffer(program, null, 'inr').price).toBe(15000);
  });

  it('uses program-level price when no duration tiers', () => {
    const program = { price_inr: 5000 };
    expect(getProgramListPrice(program, null, 'inr')).toBe(5000);
  });
});