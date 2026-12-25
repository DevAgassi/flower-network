import { METRICS_RANGES } from './monitoring.contract.js';
import {
  chartQueries,
  gridValues,
  parseAlerts,
  parseTargets,
  RANGES,
  timeGrid,
} from './prometheus.js';

const NOW = Date.parse('2026-12-25T12:00:17Z');

const matrix = (values: [number, string][]) => ({
  status: 'success',
  data: { resultType: 'matrix', result: [{ metric: {}, values }] },
});

describe('timeGrid', () => {
  it('ends on the last whole step and covers the period', () => {
    const grid = timeGrid('1h', NOW);
    expect(grid.times[0]).toBe('2026-12-25T11:00:00.000Z');
    expect(grid.times.at(-1)).toBe('2026-12-25T12:00:00.000Z');
    expect(grid.times).toHaveLength(121);
  });

  it('has whole steps in every period', () => {
    for (const range of METRICS_RANGES) {
      const { length, step } = RANGES[range];
      expect(length % step).toBe(0);
    }
  });
});

describe('chartQueries', () => {
  it('never counts a rate over less than four scrapes', () => {
    expect(chartQueries(30)[0]!.series[0]!.query).toContain('[60s]');
    expect(chartQueries(720)[0]!.series[0]!.query).toContain('[720s]');
  });
});

describe('gridValues', () => {
  const grid = timeGrid('1h', NOW);

  it('puts values at their moments and leaves gaps null', () => {
    const values = gridValues(
      matrix([
        [grid.start, '1.5'],
        [grid.start + 60, '0'],
        [grid.end, '3'],
      ]),
      grid,
    );
    expect(values.slice(0, 4)).toEqual([1.5, null, 0, null]);
    expect(values.at(-1)).toBe(3);
  });

  it('reads NaN and infinity as no data', () => {
    const values = gridValues(
      matrix([
        [grid.start, 'NaN'],
        [grid.start + 30, '+Inf'],
      ]),
      grid,
    );
    expect(values.every((value) => value === null)).toBe(true);
  });

  it('is all gaps when nothing was collected', () => {
    const values = gridValues({ data: { result: [] } }, grid);
    expect(values).toHaveLength(grid.times.length);
    expect(values.every((value) => value === null)).toBe(true);
  });

  it('refuses an answer of another shape', () => {
    expect(() => gridValues({ status: 'error' }, grid)).toThrow();
  });
});

describe('parseTargets', () => {
  it('sorts by job and knows a target that was never scraped', () => {
    const target = (job: string, health: string, lastScrape: string) => ({
      labels: { job, instance: 'x' },
      health,
      lastScrape,
    });
    expect(
      parseTargets({
        data: {
          activeTargets: [
            target('worker', 'unknown', '0001-01-01T00:00:00Z'),
            target('api', 'up', '2026-12-25T15:15:55.08673928Z'),
          ],
        },
      }),
    ).toEqual([
      { job: 'api', status: 'up', lastScrapeAt: '2026-12-25T15:15:55.086Z' },
      { job: 'worker', status: 'unknown', lastScrapeAt: null },
    ]);
  });
});

describe('parseAlerts', () => {
  it('shows no template of a quiet rule', () => {
    const annotations = {
      summary: 'Check {{ $labels.check }} found {{$value}}',
    };
    const body = {
      data: { groups: [{ rules: [{ name: 'Quiet', annotations }] }] },
    };
    expect(parseAlerts(body)[0]?.summary).toBe('Check … found …');
  });

  it('puts firing rules first, with the text of the active alert', () => {
    const alerts = parseAlerts({
      data: {
        groups: [
          { rules: [{ name: 'Calm', state: 'inactive', alerts: [] }] },
          {
            rules: [
              {
                name: 'Stale',
                state: 'firing',
                labels: { severity: 'warning' },
                annotations: { summary: 'Older than {{ $value }}' },
                alerts: [
                  {
                    activeAt: '2026-12-25T10:00:00.5Z',
                    annotations: { summary: 'Older than 3700' },
                  },
                ],
              },
            ],
          },
        ],
      },
    });
    expect(alerts).toEqual([
      {
        name: 'Stale',
        state: 'firing',
        severity: 'warning',
        summary: 'Older than 3700',
        activeAt: '2026-12-25T10:00:00.500Z',
      },
      {
        name: 'Calm',
        state: 'inactive',
        severity: null,
        summary: null,
        activeAt: null,
      },
    ]);
  });

  it('is empty when Prometheus loaded no rules', () => {
    expect(parseAlerts({ data: { groups: [] } })).toEqual([]);
  });
});
