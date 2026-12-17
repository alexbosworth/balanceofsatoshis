const {deepEqual} = require('node:assert').strict;
const test = require('node:test');

const mtokensAsBigUnit = require('./../../swaps/mtokens_as_big_unit');

const tests = [
  {
    args: {mtokens: '2000000000'},
    description: 'Whole tokens are shown with 8 decimal places',
    expected: {amount: '0.02000000'},
  },
  {
    args: {mtokens: '210000000000000000'},
    description: 'A large amount keeps its big units',
    expected: {amount: '2100000.00000000'},
  },
  {
    args: {mtokens: '1000500'},
    description: 'A fraction of a token is shown with 3 more decimal places',
    expected: {amount: '0.00001000500'},
  },
  {
    args: {mtokens: '999'},
    description: 'An amount under a token is shown',
    expected: {amount: '0.00000000999'},
  },
];

tests.forEach(({args, description, expected}) => {
  return test(description, () => {
    deepEqual(mtokensAsBigUnit(args), expected, 'Got expected amount');

    return;
  });
});
