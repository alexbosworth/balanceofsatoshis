const {rejects} = require('node:assert').strict;
const test = require('node:test');

const method = require('./../../wallets/get_received_chart');

const makeArgs = overrides => {
  const args = {days: 7, lnds: [{}]};

  Object.keys(overrides).forEach(k => args[k] = overrides[k]);

  return args;
};

const tests = [
  {
    args: makeArgs({lnds: undefined}),
    description: 'LNDs are required',
    error: [400, 'ExpectedLndToGetFeesChart'],
  },
  {
    args: makeArgs({lnds: []}),
    description: 'An LND is required',
    error: [400, 'ExpectedAnLndToGetFeesChart'],
  },
  {
    args: makeArgs({days: [3, 5]}),
    description: 'A days count that is given more than once is rejected',
    error: [400, 'ExpectedSingleDaysCountToGetReceivedChart'],
  },
];

tests.forEach(({args, description, error}) => {
  return test(description, async () => {
    await rejects(method(args), error, 'Got expected error');

    return;
  });
});
