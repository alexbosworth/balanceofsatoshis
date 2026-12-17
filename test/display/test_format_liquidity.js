const {deepEqual} = require('node:assert').strict;
const test = require('node:test');

// Colors are off when output is not to a terminal, so they are forced on
process.env.FORCE_COLOR = '1';

const {bold} = require('colorette');
const {dim} = require('colorette');
const {green} = require('colorette');

const method = require('./../../display/format_liquidity');

// A balance of 0.04 that is all usable
const makeArgs = overrides => {
  const args = {tokens: 4000000, usable: 4000000};

  Object.keys(overrides).forEach(k => args[k] = overrides[k]);

  return args;
};

const tests = [
  {
    args: makeArgs({}),
    description: 'A usable balance stands out',
    expected: {display: green('0.04000000')},
  },
  {
    args: makeArgs({usable: 0}),
    description: 'A balance that is all reserve is shown but does not',
    expected: {display: dim('0.04000000')},
  },
  {
    args: makeArgs({usable: 500000}),
    description: 'A balance that is mostly reserve is shown plainly',
    expected: {display: '0.04000000'},
  },
  {
    args: makeArgs({tokens: 500000000, usable: 495000000}),
    description: 'A large usable balance stands out the most',
    expected: {display: bold(green('5.00000000'))},
  },
  {
    args: makeArgs({is_monochrome: true, usable: 0}),
    description: 'No styles are applied in monochrome',
    expected: {display: '0.04000000'},
  },
  {
    args: makeArgs({tokens: 0, usable: 0}),
    description: 'No liquidity shows nothing',
    expected: {display: ' '},
  },
];

tests.forEach(({args, description, expected}) => {
  return test(description, () => {
    deepEqual(method(args), expected, 'Got expected display');

    return;
  });
});
