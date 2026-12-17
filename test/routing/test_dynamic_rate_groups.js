const {deepEqual} = require('node:assert').strict;
const test = require('node:test');

const method = require('./../../routing/dynamic_rate_groups');

// Forwards sorted by rate: most of the amount paid 1000 or 2000
const makeArgs = overrides => {
  const args = {
    forwards: [
      {mtokens: '100000000000', rate: 1000},
      {mtokens: '10000000', rate: 1200},
      {mtokens: '10000000', rate: 1800},
      {mtokens: '100000000000', rate: 2000},
    ],
  };

  Object.keys(overrides).forEach(k => args[k] = overrides[k]);

  return args;
};

const makeExpected = overrides => {
  const expected = {keys: [0, undefined, undefined, 1]};

  Object.keys(overrides).forEach(k => expected[k] = overrides[k]);

  return expected;
};

const tests = [
  {
    args: makeArgs({}),
    description: 'Forwards far from where the amount is are in no group',
    expected: makeExpected({}),
  },
  {
    args: makeArgs({forwards: []}),
    description: 'No forwards make no groups',
    expected: makeExpected({keys: []}),
  },
  {
    args: makeArgs({
      forwards: [
        {mtokens: '100000000000', rate: 0},
        {mtokens: '100000000000', rate: 1000},
        {mtokens: '10000000', rate: 1030},
      ],
    }),
    description: 'A forward near where the amount is joins that group',
    expected: makeExpected({keys: [0, 1, 1]}),
  },
  {
    args: makeArgs({
      forwards: [...Array(200)].map((_, i) => {
        return {mtokens: '1000', rate: Math.round(100 * 1.04 ** i)};
      }),
    }),
    description: 'Forwards that are spread thin are a single group',
    expected: makeExpected({keys: [...Array(200)].map(() => 0)}),
  },
];

tests.forEach(({args, description, expected}) => {
  return test(description, () => {
    deepEqual(method(args), expected, 'Got expected groups');

    return;
  });
});
