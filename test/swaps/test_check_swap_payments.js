const {deepEqual} = require('node:assert').strict;
const EventEmitter = require('node:events');
const {rejects} = require('node:assert').strict;
const test = require('node:test');

const checkSwapPayments = require('./../../swaps/check_swap_payments');

const depositId = Buffer.alloc(32, 1).toString('hex');
const fundId = Buffer.alloc(32, 2).toString('hex');
const notMade = {details: `payment isn't initiated`};

const peer = Buffer.alloc(33, 3).toString('hex');

// Details of a payment as LND tracks it
const details = {
  creation_date: '1',
  creation_time_ns: '1000000000',
  fee_msat: '1000',
  fee_sat: '1',
  htlcs: [{
    attempt_id: '1',
    attempt_time_ns: '1000000000',
    resolve_time_ns: '0',
    route: {
      hops: [{
        amt_to_forward_msat: '100000',
        chan_id: '1',
        custom_records: {},
        expiry: 500,
        fee_msat: '0',
        pub_key: peer,
        tlv_payload: true,
      }],
      total_amt_msat: '100000',
      total_fees_msat: '0',
      total_time_lock: 500,
    },
    status: 'IN_FLIGHT',
  }],
  payment_index: '1',
  payment_preimage: Buffer.alloc(32).toString('hex'),
  payment_request: '',
  value_msat: '100000',
  value_sat: '100',
};

const warning = {
  continuing_in_case_swap_was_paid_from_another_wallet: true,
  no_swap_payments_made_from_this_node: true,
};

// LND that looks up each payment, by its hash, as an error or as a status
const makeLnd = ({payments}) => {
  return {
    router: {
      trackPaymentV2: ({payment_hash}) => {
        const emitter = new EventEmitter();
        const payment = payments[payment_hash.toString('hex')];

        emitter.cancel = () => {};

        process.nextTick(() => {
          if (!!payment.error) {
            return emitter.emit('error', payment.error);
          }

          return emitter.emit('data', {
            ...details,
            payment_hash: payment_hash.toString('hex'),
            status: payment.status,
          });
        });

        return emitter;
      },
    },
  };
};

const makeArgs = overrides => {
  const logged = [];

  const args = {
    logged,
    ids: [depositId, fundId],
    lnd: makeLnd({
      payments: {[depositId]: {error: notMade}, [fundId]: {error: notMade}},
    }),
    logger: {info: message => logged.push(message)},
  };

  Object.keys(overrides).forEach(k => args[k] = overrides[k]);

  return args;
};

const makeExpected = overrides => {
  const expected = {logged: [warning], result: {is_started: false}};

  Object.keys(overrides).forEach(k => expected[k] = overrides[k]);

  return expected;
};

// A swap that has a payment from this node is started without a warning
const started = makeExpected({logged: [], result: {is_started: true}});

const errors = [
  {
    args: makeArgs({ids: undefined}),
    description: 'Payment ids are required',
    error: [400, 'ExpectedPaymentIdsToCheckSwapPayments'],
  },
  {
    args: makeArgs({lnd: undefined}),
    description: 'LND is required',
    error: [400, 'ExpectedLndToCheckSwapPayments'],
  },
  {
    args: makeArgs({logger: undefined}),
    description: 'A logger is required',
    error: [400, 'ExpectedLoggerToCheckSwapPayments'],
  },
  {
    args: makeArgs({
      lnd: makeLnd({
        payments: {
          [depositId]: {error: {details: 'err'}},
          [fundId]: {error: notMade},
        },
      }),
    }),
    description: 'A failure to look up a payment is returned',
    error: [503, 'UnexpectedGetPaymentError', {err: {details: 'err'}}],
  },
];

const tests = [
  {
    args: makeArgs({}),
    description: 'A swap with no payments from this node gets a warning',
    expected: makeExpected({}),
  },
  {
    args: makeArgs({
      lnd: makeLnd({
        payments: {
          [depositId]: {status: 'FAILED'},
          [fundId]: {error: notMade},
        },
      }),
    }),
    description: 'A swap with only a failed payment gets a warning',
    expected: makeExpected({}),
  },
  {
    args: makeArgs({
      lnd: makeLnd({
        payments: {
          [depositId]: {status: 'IN_FLIGHT'},
          [fundId]: {error: notMade},
        },
      }),
    }),
    description: 'A swap with a payment in flight is started',
    expected: started,
  },
  {
    args: makeArgs({
      lnd: makeLnd({
        payments: {
          [depositId]: {error: notMade},
          [fundId]: {status: 'IN_FLIGHT'},
        },
      }),
    }),
    description: 'A swap with only its funding payment made is started',
    expected: started,
  },
];

errors.forEach(({args, description, error}) => {
  return test(description, async () => {
    await rejects(checkSwapPayments(args), error, 'Got expected error');

    return;
  });
});

tests.forEach(({args, description, expected}) => {
  return test(description, async () => {
    const result = await checkSwapPayments(args);

    deepEqual({result, logged: args.logged}, expected, 'Got expected result');

    return;
  });
});
