const {deepEqual} = require('node:assert').strict;
const test = require('node:test');
const {throws} = require('node:assert').strict;

const method = require('./../../routing/forwards_by_rate');

// A forward of an amount that paid a fee, in millitokens
const forward = (mtokens, fee) => ({
  fee: fee / 1e3,
  fee_mtokens: fee.toString(),
  mtokens: mtokens.toString(),
  tokens: mtokens / 1e3,
});

// A forward of an amount that paid a fee rate
const at = (mtokens, rate) => forward(mtokens, mtokens * rate / 1e6);

// A group as its count and its lowest and highest rate
const summary = ({groups}) => groups.map(group => {
  // The forwards in no other group have no rates
  if (!!group.is_other) {
    return [group.count, 'other'].join('/');
  }

  return [group.count, group.min_rate, group.max_rate].join('/');
});

// Two rates that most of the amount paid, and small forwards at other rates
const noisy = [
  at(1e11, 1000),
  at(1e7, 1030),
  at(1e7, 1200),
  at(1e7, 1800),
  at(1e11, 2000),
  at(1e6, 50000),
  at(1e6, 0),
  at(2e6, 333),
];

// The median rate of each group, then the median rate of all forwards
const medianRates = n => {
  return n.groups.map(n => n.median_rate).concat(n.median_rate);
};

const makeArgs = overrides => {
  const args = {
    forwards: [
      forward(1e11, 1e9),
      forward(2e11, 4e9),
      forward(5e10, 5.1e8),
      forward(1e9, 0),
    ],
  };

  Object.keys(overrides).forEach(k => args[k] = overrides[k]);

  return args;
};

// Forwards of the same amount at rates that are each 4% higher
const thin = [...Array(300)].map((_, i) => {
  return at(1e9, Math.round(100 * 1.04 ** i));
});

// Forwards that each paid double the rate of the one before
const doubling = [...Array(20)].map((_, i) => forward(1e9, 1e3 * 2 ** i));

const tests = [
  {
    args: makeArgs({forwards: undefined}),
    description: 'Forwards are required',
    error: 'ExpectedArrayOfForwardsToGroupByRate',
  },
  {
    args: makeArgs({}),
    description: 'Forwards are grouped by where the amounts concentrate',
    expected: ['2/10000/10200', '1/20000/20000', '1/other'],
    medians: [10000, 20000, 0, 20000],
  },
  {
    args: makeArgs({forwards: noisy}),
    description: 'Small forwards at other rates are not in the groups',
    expected: ['2/1000/1000', '1/2000/2000', '5/other'],
  },
  {
    args: makeArgs({
      forwards: [at(1e11, 400), at(1e11, 480), at(1e11, 490)],
    }),
    description: 'Rates that are near are a group, rates further are not',
    expected: ['1/400/400', '2/480/490'],
  },
  {
    args: makeArgs({
      forwards: [...Array(300)].map((_, i) => at(1e9, 100 + i * 100)),
    }),
    description: 'The rates of a group are those of nearly all its amount',
    expected: ['11/6700/7700', '223/8000/29800', '66/other'],
  },
  {
    args: makeArgs({forwards: thin}),
    description: 'Forwards that are spread thin are a single group',
    expected: ['300/108/11012057'],
  },
  {
    args: makeArgs({forwards: [at(1e9, 0), at(1e9, 0)]}),
    description: 'Forwards that paid no fee are a group',
    expected: ['2/0/0'],
  },
  {
    args: makeArgs({forwards: []}),
    description: 'No forwards make no groups',
    expected: [],
    medians: [undefined],
  },
  {
    args: makeArgs({
      forwards: [forward(1e6, 1900), forward(1e9, 1e6), forward(1e6, 1100)],
    }),
    description: 'The median is by the amount forwarded and not by count',
    expected: ['1/1000/1000', '2/other'],
    medians: [1000, 1100, 1000],
  },
  {
    args: makeArgs({
      forwards: [forward(1000000, 1000), forward(1000001, 2000)],
    }),
    description: 'The median is the rate that over half the amount paid',
    expected: ['1/1000/1000', '1/1999/1999'],
    medians: [1000, 1999, 1999],
  },
  {
    args: makeArgs({forwards: [at(1e6, 1000), at(1e6, 2000)]}),
    description: 'The median of two equal amounts is the lower rate',
    expected: ['1/1000/1000', '1/2000/2000'],
    medians: [1000, 2000, 1000],
  },
  {
    args: makeArgs({forwards: doubling}),
    description: 'Groups are limited to the widest gaps in rate',
    expected: 12,
  },
];

tests.forEach(({args, description, error, expected, medians}) => {
  return test(description, () => {
    if (!!error) {
      throws(() => method(args), new Error(error), 'Got expected error');
    } else if (typeof expected === 'number') {
      deepEqual(method(args).groups.length, expected, 'Got groups count');
    } else {
      deepEqual(summary(method(args)), expected, 'Got expected groups');
    }

    if (!!medians) {
      deepEqual(medianRates(method(args)), medians, 'Got expected medians');
    }

    return;
  });
});
