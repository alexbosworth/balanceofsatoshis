const {deepEqual} = require('node:assert').strict;
const EventEmitter = require('node:events');
const {rejects} = require('node:assert').strict;
const test = require('node:test');

const {listChannelsResponse} = require('./../fixtures');
const method = require('./../../offchain/settle_virtual_payment');

const ended = [503, 'ExpectedOpenStreamToResolveForwardRequest'];
const preimage = Buffer.alloc(32, 4).toString('hex');
const sharedSecret = Buffer.alloc(32, 6).toString('hex');
const writeError = [503, 'UnexpectedErrorWritingForwardResolution'];

// LND where the payment is pending on its channel until it is resolved
const makeLnd = ({err, held}) => {
  const htlc = {
    amount: '1000',
    expiration_height: 900100,
    forwarding_channel: '0',
    forwarding_htlc_index: '0',
    hash_lock: Buffer.alloc(32),
    htlc_index: '1',
    incoming: true,
  };

  return {
    default: {
      listChannels: ({}, cbk) => {
        // Exit early when the channels cannot be listed
        if (!!err) {
          return cbk(err);
        }

        return cbk(null, {
          channels: [{
            ...listChannelsResponse.channels[0],
            pending_htlcs: !held().resolved ? [htlc] : [],
          }],
        });
      },
    },
  };
};

// The held payment, noting how it is resolved. LND reports the outcome of the
// payment once it is resolved, unless its events are missed or not reported
const makePayment = args => {
  const payment = {
    attempts: [],
    in_channel: '0x0x1',
    in_payment: 1,
    shared_secret: sharedSecret,
  };

  const report = ({settled}) => setImmediate(() => {
    // Exit early when LND does not report the outcome
    if (!!args.is_silent) {
      return;
    }

    // Events stop and start again without the outcome when they are missed
    if (!!args.missed) {
      payment.htlcs.emit('restarting');

      return payment.htlcs.emit('subscribed');
    }

    return payment.htlcs.emit('resolved', {
      in_channel: payment.in_channel,
      in_payment: payment.in_payment,
      is_settled: settled,
    });
  });

  payment.reject = async n => {
    if (!!args.unfailable) {
      throw ended;
    }

    payment.resolved = {reject: n};

    return report({settled: false});
  };

  payment.settle = async n => {
    payment.attempts.push(n);

    if (payment.attempts.length <= (args.failures || 0)) {
      throw args.error || writeError;
    }

    payment.resolved = {settle: n};

    return report({settled: args.outcome !== false});
  };

  return payment;
};

const makeArgs = overrides => {
  const args = {
    amount: '1000',
    htlcs: new EventEmitter(),
    is_watching: true,
    lnd: makeLnd({held: () => args.payment}),
    logger: {error: () => {}, info: () => {}},
    network: 'btc',
    payment: makePayment({}),
    provider: 'coinbase',
    request: ({}, cbk) => cbk('err'),
    secret: preimage,
    tokens: 1000,
  };

  Object.keys(overrides).forEach(k => args[k] = overrides[k]);

  // The payment reports its outcome on the HTLC events
  if (!!args.payment) {
    args.payment.htlcs = args.htlcs;
  }

  return args;
};

// The payment is failed as the virtual node
const failed = reason => ({
  reject: {failure_authentication: [sharedSecret], failure_reason: reason},
});

const settled = {settle: {secret: preimage}};

// The preimage was sent, but LND did not report the outcome of the payment
const unconfirmed = [
  503,
  'FailedToConfirmVirtualPaymentWasResolved',
  {
    err: [503, 'ExpectedOutcomeOfSettledVirtualPayment'],
    is_preimage_sent: true,
  },
];

const makeExpected = overrides => {
  const expected = {resolved: settled, result: {is_settled: true}};

  Object.keys(overrides).forEach(k => expected[k] = overrides[k]);

  return expected;
};

const errors = [
  {
    args: makeArgs({htlcs: undefined}),
    description: 'HTLC events are required',
    error: [400, 'ExpectedHtlcEventsToSettleVirtualPayment'],
  },
  {
    args: makeArgs({lnd: undefined}),
    description: 'LND is required',
    error: [400, 'ExpectedLndToSettleVirtualPayment'],
  },
  {
    args: makeArgs({logger: undefined}),
    description: 'A logger is required',
    error: [400, 'ExpectedLoggerToSettleVirtualPayment'],
  },
  {
    args: makeArgs({payment: undefined}),
    description: 'A held payment is required',
    error: [400, 'ExpectedHeldPaymentToSettleVirtualPayment'],
  },
  {
    args: makeArgs({secret: undefined}),
    description: 'An invoice secret is required',
    error: [400, 'ExpectedInvoiceSecretToSettleVirtualPayment'],
  },
  {
    args: makeArgs({tokens: undefined}),
    description: 'Invoiced tokens are required',
    error: [400, 'ExpectedInvoicedTokensToSettleVirtualPayment'],
  },
  {
    args: makeArgs({payment: makePayment({failures: 3})}),
    description: 'A payment that cannot be sent a settle is failed back',
    error: [
      503,
      'FailedToSettleVirtualPayment',
      {err: writeError, is_failed_back: true},
    ],
  },
  {
    args: makeArgs({
      payment: makePayment({error: ended, failures: 3, unfailable: true}),
    }),
    description: 'A payment that cannot be failed back is returned as held',
    error: [
      503,
      'FailedToSettleVirtualPayment',
      {err: ended, is_failed_back: false},
    ],
  },
  {
    args: makeArgs({payment: makePayment({missed: true})}),
    description: 'A payment with a missed outcome is not known to be settled',
    error: unconfirmed,
  },
  {
    args: makeArgs({is_watching: false}),
    description: 'A payment settled without events is not known as settled',
    error: unconfirmed,
  },
  {
    args: makeArgs({
      lnd: makeLnd({err: 'err'}),
      payment: makePayment({is_silent: true}),
    }),
    description: 'A failed lookup of the settled payment is returned',
    error: [
      503,
      'FailedToConfirmVirtualPaymentWasResolved',
      {
        err: [503, 'UnexpectedGetChannelsError', {err: 'err'}],
        is_preimage_sent: true,
      },
    ],
  },
];

const tests = [
  {
    args: makeArgs({}),
    description: 'The payment is settled',
    expected: makeExpected({}),
  },
  {
    args: makeArgs({payment: makePayment({failures: 1})}),
    description: 'A failed write of a settle is tried again',
    expected: makeExpected({}),
  },
  {
    args: makeArgs({is_rejecting_option: true}),
    description: 'A payment is settled when the amount did not increase',
    expected: makeExpected({}),
  },
  {
    args: makeArgs({amount: '2000', is_rejecting_option: true}),
    description: 'The payment is failed when the amount increased',
    expected: makeExpected({
      resolved: failed('unknown_payment_hash'),
      result: {is_settled: false},
    }),
  },
  {
    args: makeArgs({
      amount: '2000',
      is_rejecting_option: true,
      payment: makePayment({unfailable: true}),
    }),
    description: 'A payment that cannot be failed is not settled',
    expected: makeExpected({resolved: undefined, result: {is_settled: false}}),
  },
  {
    args: makeArgs({amount: '1*USD', is_rejecting_option: true}),
    description: 'The payment is failed when the amount cannot be checked',
    expected: makeExpected({
      resolved: failed('temporary_node_failure'),
      result: {is_settled: false},
    }),
  },
  {
    args: makeArgs({lnd: makeLnd({err: 'err'})}),
    description: 'A reported settle is not undone by a failed lookup',
    expected: makeExpected({}),
  },
  {
    args: makeArgs({payment: makePayment({outcome: false})}),
    description: 'A payment that LND fails after the settle is not settled',
    expected: makeExpected({result: {is_settled: false}}),
  },
  {
    args: makeArgs({expires_at: new Date(Date.now() - 1).toISOString()}),
    description: 'No preimage is sent when the invoice expired',
    expected: makeExpected({
      resolved: failed('unknown_payment_hash'),
      result: {is_settled: false},
    }),
  },
];

errors.forEach(({args, description, error}) => {
  return test(description, async () => {
    await rejects(method(args), error, 'Got expected error');

    return;
  });
});

tests.forEach(({args, description, expected}) => {
  return test(description, async () => {
    const result = await method(args);

    const {resolved} = args.payment;

    deepEqual({resolved, result}, expected, 'Got expected result');

    return;
  });
});

// Only a failed write is tried again
test('A settle is not sent again on a closed stream', async () => {
  const args = makeArgs({
    payment: makePayment({error: ended, failures: 3}),
  });

  await rejects(method(args), 'The payment is not settled');

  deepEqual(args.payment.attempts.length, 1, 'A closed stream is not retried');
  deepEqual(
    args.payment.resolved,
    failed('temporary_node_failure'),
    'Failed back'
  );

  return;
});

// A payment is settled once LND stops holding it
test('A settled payment is waited on until LND resolves it', async () => {
  const lookups = [];

  const args = makeArgs({payment: makePayment({is_silent: true})});

  // LND holds the payment for one more lookup after the settle is sent, and
  // then reports it as settled
  args.lnd = makeLnd({
    held: () => {
      lookups.push(lookups.length + 1);

      // Exit early when LND still holds the payment
      if (lookups.length === 1) {
        return {};
      }

      args.htlcs.emit('resolved', {
        in_channel: args.payment.in_channel,
        in_payment: args.payment.in_payment,
        is_settled: true,
      });

      return {resolved: args.payment.resolved};
    },
  });

  deepEqual(await method(args), {is_settled: true}, 'The payment is settled');
  deepEqual(lookups, [1, 2], 'The payment is looked up until it resolves');

  return;
});

// Waiting for a payment to resolve ends when waiting is stopped
test('Waiting for a settled payment to resolve can be stopped', async () => {
  const stop = new AbortController();

  const args = makeArgs({
    payment: makePayment({is_silent: true}),
    signal: stop.signal,
  });

  // LND keeps holding the payment after the settle is sent
  args.lnd = makeLnd({held: () => ({resolved: undefined})});

  const settling = method(args);

  await new Promise(resolve => setTimeout(resolve, 100));

  stop.abort();

  await rejects(
    settling,
    [
      503,
      'FailedToConfirmVirtualPaymentWasResolved',
      {
        err: [503, 'StoppedWaitingForVirtualPaymentToResolve'],
        is_preimage_sent: true,
      },
    ],
    'The payment is not confirmed as resolved'
  );

  return;
});

// A settle that is tried again after the invoice expired is not tried
test('No settle is tried again after the invoice expired', async () => {
  const args = makeArgs({
    expires_at: new Date(Date.now() + 500).toISOString(),
    payment: makePayment({failures: 1}),
  });

  await rejects(
    method(args),
    [
      503,
      'FailedToSettleVirtualPayment',
      {
        err: [400, 'ExpectedUnexpiredInvoiceToSettleVirtualPayment'],
        is_failed_back: true,
      },
    ],
    'The payment is not settled after the expiry'
  );

  deepEqual(args.payment.attempts.length, 1, 'The settle is not tried again');
  deepEqual(
    args.payment.resolved,
    failed('unknown_payment_hash'),
    'The payment is failed like a payment after the expiry'
  );

  return;
});

// An outcome that LND does not report is not taken as a settled payment
test('A payment without a reported outcome is not settled', async () => {
  const args = makeArgs({payment: makePayment({is_silent: true})});

  await rejects(method(args), unconfirmed, 'Not known to be settled');

  return;
});
