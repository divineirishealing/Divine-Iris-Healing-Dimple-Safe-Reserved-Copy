import { buildDashboardQuoteRequestKey } from '../sacredHomeSessionCache';

describe('sacredHomeSessionCache', () => {
  it('buildDashboardQuoteRequestKey is stable for guest id order', () => {
    const a = buildDashboardQuoteRequestKey('p1', 1, ['b', 'a'], true);
    const b = buildDashboardQuoteRequestKey('p1', 1, ['a', 'b'], true);
    expect(a).toBe(b);
    expect(a).toBe('p1|1|a:b|1');
  });
});