const {deepEqual} = require('node:assert').strict;
const test = require('node:test');
const {throws} = require('node:assert').strict;

const {formatTokens} = require('ln-sync');

const {feePaidHeading} = require('./../../routing/constants');
const {feePaidTotalsHeading} = require('./../../routing/constants');
const {feeRateHeading} = require('./../../routing/constants');
const {feeRateTotalsHeading} = require('./../../routing/constants');
const method = require('./../../routing/fee_rate_rows');

const average = '10066 (1.01%)';
const median = '10000 (1.00%)';

// Amounts forwarded have colors when colors are on, like in a terminal
const doubled = formatTokens({tokens: 300000000}).display;
const forwarded = formatTokens({tokens: 150000000}).display;

// A group of 2 forwards of 1.5 BTC in total that paid about 1%
const makeGroup = overrides => {
  const group = {
    count: 2,
    fee: 1510000,
    fee_mtokens: '1510000000',
    max_rate: 19999,
    median_rate: 10000,
    min_rate: 10000,
    mtokens: '150000000000',
    tokens: 150000000,
  };

  Object.keys(overrides).forEach(k => group[k] = overrides[k]);

  return group;
};

const makeArgs = overrides => {
  const args = {groups: [makeGroup({})], median_rate: 10000};

  Object.keys(overrides).forEach(k => args[k] = overrides[k]);

  return args;
};

const makeExpected = overrides => {
  const expected = {
    rows: [
      feeRateHeading,
      ['10000-19999', average, median, forwarded, '0.01510000', '2'],
    ],
    summary: [
      feeRateTotalsHeading,
      [average, median, forwarded, '0.01510000', '2'],
    ],
  };

  Object.keys(overrides).forEach(k => expected[k] = overrides[k]);

  return expected;
};

const tests = [
  {
    args: makeArgs({groups: undefined}),
    description: 'Groups are required',
    error: 'ExpectedArrayOfGroupsForFeeRateRows',
  },
  {
    args: makeArgs({}),
    description: 'A group is a row, with a row of totals',
    expected: makeExpected({}),
  },
  {
    args: makeArgs({
      fiat: 'USD',
      groups: [makeGroup({fee: 15.1, tokens: 1500})],
    }),
    description: 'Amounts are shown in fiat',
    expected: makeExpected({
      rows: [
        feeRateHeading,
        ['10000-19999', average, median, '1500.00 USD', '15.10 USD', '2'],
      ],
      summary: [
        feeRateTotalsHeading,
        [average, median, '1500.00 USD', '15.10 USD', '2'],
      ],
    }),
  },
  {
    args: makeArgs({
      groups: [
        makeGroup({max_rate: 10066, min_rate: 10066}),
        makeGroup({is_other: true, max_rate: undefined, min_rate: undefined}),
      ],
    }),
    description: 'A single rate and the forwards in no group are shown',
    expected: makeExpected({
      rows: [
        feeRateHeading,
        ['10066', average, median, forwarded, '0.01510000', '2'],
        ['Other', average, median, forwarded, '0.01510000', '2'],
      ],
      summary: [
        feeRateTotalsHeading,
        [average, median, doubled, '0.03020000', '4'],
      ],
    }),
  },
  {
    args: makeArgs({is_paid: true}),
    description: 'Groups of payments have headings of what was paid',
    expected: makeExpected({
      rows: [
        feePaidHeading,
        ['10000-19999', average, median, forwarded, '0.01510000', '2'],
      ],
      summary: [
        feePaidTotalsHeading,
        [average, median, forwarded, '0.01510000', '2'],
      ],
    }),
  },
  {
    args: makeArgs({groups: [], median_rate: undefined}),
    description: 'No groups return the headings and empty totals',
    expected: makeExpected({
      rows: [feeRateHeading],
      summary: [feeRateTotalsHeading, ['', '', ' ', '0.00000000', '0']],
    }),
  },
];

tests.forEach(({args, description, error, expected}) => {
  return test(description, () => {
    if (!!error) {
      throws(() => method(args), new Error(error), 'Got expected error');
    } else {
      deepEqual(method(args), expected, 'Got expected rows');
    }

    return;
  });
});
