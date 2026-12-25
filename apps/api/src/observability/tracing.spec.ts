import { hideQuery } from './tracing.js';

describe('hideQuery', () => {
  it('replaces the query of a span, whatever its parameters are', () => {
    expect(hideQuery({ url: '/customers?q=olena%40example.com' })).toEqual({
      'url.query': 'REDACTED',
    });
  });

  it('adds nothing to a request without a query', () => {
    expect(hideQuery({ url: '/customers' })).toEqual({});
    expect(hideQuery({})).toEqual({});
  });
});
