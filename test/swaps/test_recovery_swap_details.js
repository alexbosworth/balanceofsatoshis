const {deepEqual} = require('node:assert').strict;
const test = require('node:test');

const {decodeOffToOnRestart} = require('paid-services');
const {encodeOffToOnRestart} = require('paid-services');

const recoverySwapDetails = require('./../../swaps/recovery_swap_details');

const noDepositLimit = Number.MAX_SAFE_INTEGER;

// Details of a restart code, as decoded when a swap is recovered
const makeArgs = overrides => {
  const restart = {
    is_external_funding: true,
    is_loop_service: true,
    max_deposit_fee: 1000,
    min_confirmations: 3,
    recovery: '01',
    request: '02',
    response: '03',
    sweep_address: 'address',
  };

  Object.keys(overrides).forEach(k => restart[k] = overrides[k]);

  const decoded = decodeOffToOnRestart({
    restart: encodeOffToOnRestart(restart).restart,
  });

  return {
    is_loop_service: decoded.is_loop_service,
    max_deposit_fee: decoded.max_deposit_fee,
    min_confirmations: decoded.min_confirmations,
    recovery: decoded.recovery,
    response: decoded.response,
    sweep_address: decoded.sweep_address,
  };
};

const makeExpected = overrides => {
  const expected = {
    is_external_funding: true,
    is_loop_service: true,
    max_deposit: noDepositLimit,
    max_fee_deposit: 1000,
    min_confirmations: 3,
    recovery: '01',
    response: '03',
    sweep_address: 'address',
  };

  Object.keys(overrides).forEach(k => expected[k] = overrides[k]);

  return expected;
};

const tests = [
  {
    args: makeArgs({}),
    description: 'A swap out code has no deposit limit and pays nothing',
    expected: makeExpected({}),
  },
  {
    args: makeArgs({is_external_funding: false}),
    description: 'A swap service swap that pays for itself pays nothing',
    expected: makeExpected({}),
  },
  {
    args: makeArgs({is_loop_service: false}),
    description: 'A peer swap has no deposit limit',
    expected: makeExpected({is_loop_service: false}),
  },
  {
    args: makeArgs({is_external_funding: false, is_loop_service: false}),
    description: 'A peer swap that pays for itself has its funding shown',
    expected: makeExpected({is_loop_service: false}),
  },
  {
    args: makeArgs({min_confirmations: undefined, sweep_address: undefined}),
    description: 'Confirmations and a sweep address are optional',
    expected: makeExpected({
      min_confirmations: undefined,
      sweep_address: undefined,
    }),
  },
];

tests.forEach(({args, description, expected}) => {
  return test(description, () => {
    deepEqual(recoverySwapDetails(args), expected, 'Got expected details');

    return;
  });
});
