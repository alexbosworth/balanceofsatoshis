const {deepEqual} = require('node:assert').strict;
const EventEmitter = require('node:events');
const {rejects} = require('node:assert').strict;
const test = require('node:test');

const processOrder = require('./../../lsp/process_order');

const decodeMessage = hex => JSON.parse(Buffer.from(hex, 'hex').toString());
const encodeMessage = n => Buffer.from(JSON.stringify(n)).toString('hex');
const isRetention = ({arguments: [, ms]}) => ms === 1000 * 60 * 60 * 2;
const request = 'lnbc1pvjluezpp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqdpl2pkx2ctnv5sxxmmwwd5kgetjypeh2ursdae8g6twvus8g6rfwvs8qun0dfjkxaq8rkx3yf5tcsyz3d73gafnh3cax9rn449d9p5uxz9ezhhypd0elx87sjle52x86fux2ypatgddc6k63n7erqz25le42c4u4ecky03ylcqca784w';

// Make a stand-in LND that notes what is canceled, sent to peers and watched
const makeLnd = ({canceled, failure, sent, watched}) => {
  return {
    default: {
      getNodeInfo: ({}, cbk) => cbk({details: 'unable to find node'}),
      sendCustomMessage: (args, cbk) => {
        // Exit early when the peer cannot be sent messages
        if (!!failure) {
          return cbk(failure);
        }

        sent.push(decodeMessage(args.data.toString('hex')));

        return cbk();
      },
    },
    invoices: {
      addHoldInvoice: ({}, cbk) => cbk(null, {payment_request: request}),
      cancelInvoice: (args, cbk) => {
        canceled.push(args.payment_hash.toString('hex').length);

        return cbk();
      },
      subscribeSingleInvoice: ({}) => {
        const emitter = new EventEmitter();

        watched.push(emitter);

        emitter.cancel = () => {};

        // The wait for the payment is stopped by an error
        process.nextTick(() => emitter.emit('error', new Error('stopped')));

        return emitter;
      },
    },
    wallet: {estimateFee: ({}, cbk) => cbk(null, {sat_per_kw: '250'})},
  };
};

const makeParams = overrides => {
  const params = {
    announce_channel: true,
    channel_expiry_blocks: 13000,
    client_balance_sat: '0',
    funding_confirms_within_blocks: 6,
    lsp_balance_sat: '100000000',
  };

  Object.keys(overrides).forEach(k => params[k] = overrides[k]);

  return params;
};

// Make a description of the invalid params error that is sent for a property
const makeInvalid = ({message, property}) => {
  return {
    orders: [],
    sent: [{
      error: {
        code: -32606,
        data: {message, property},
        message: 'Invalid params',
      },
      id: 'id',
      jsonrpc: '2.0',
    }],
  };
};

const tests = [
  {
    args: {params: {channel_expiry_blocks: -1}},
    description: 'A channel expiry below zero is not accepted',
    expected: makeInvalid({
      message: 'MissingChannelExpiryBlocksInCreateOrderRequest',
      property: 'channel_expiry_blocks',
    }),
  },
  {
    args: {params: {channel_expiry_blocks: 0.0001}},
    description: 'A channel expiry of part of a block is not accepted',
    expected: makeInvalid({
      message: 'MissingChannelExpiryBlocksInCreateOrderRequest',
      property: 'channel_expiry_blocks',
    }),
  },
  {
    args: {params: {funding_confirms_within_blocks: 1.5}},
    description: 'A funding confirmation target must be a count of blocks',
    expected: makeInvalid({
      message: 'MissingConfirmsWithinBlocksInCreateOrderRequest',
      property: 'funding_confirms_within_blocks',
    }),
  },
  {
    args: {params: {lsp_balance_sat: '100000000.5'}},
    description: 'A channel balance must be a whole amount',
    expected: makeInvalid({
      message: 'MissingLspBalanceInCreateOrderRequest',
      property: 'lsp_balance_sat',
    }),
  },
  {
    args: {params: {}},
    description: 'An order is quoted with the fee for the full channel expiry',
    error: [503, 'SubscriptionToOpenChannelInvoiceFails'],
    expected: {
      canceled: [],
      fee: '322487',
      orders: 1,
      retaining: 1,
      watched: 1,
    },
  },
  {
    args: {failure: {details: 'peer is not connected'}},
    description: 'An order that cannot be sent to the client is canceled',
    error: [503, 'UnexpectedErrorSendingMessageToPeer'],
    expected: {
      canceled: [64],
      fee: undefined,
      orders: 0,
      retaining: 0,
      watched: 0,
    },
  },
];

tests.forEach(({args, description, error, expected}) => {
  return test(description, async t => {
    const canceled = [];
    const orders = new Map();
    const sent = [];
    const timers = t.mock.method(globalThis, 'setTimeout');
    const watched = [];

    const ordering = processOrder({
      orders,
      base_fee: 75000,
      fee_rate: 10000,
      lnd: makeLnd({canceled, sent, watched, failure: args.failure}),
      logger: {info: () => {}},
      max_capacity: 1e8,
      message: encodeMessage({
        id: 'id',
        jsonrpc: '2.0',
        method: 'lsps1.create_order',
        params: makeParams(args.params || {}),
      }),
      min_capacity: 1e6,
      private_fee_rate: 1000,
      to_peer: Buffer.alloc(33, 3).toString('hex'),
    });

    // Exit early when the order is turned down with an error message
    if (!error) {
      await ordering;

      deepEqual({sent, orders: [...orders]}, expected, 'Got error message');

      return;
    }

    await rejects(ordering, err => {
      const [code, message] = err;

      deepEqual([code, message], error, 'Got expected error');

      return true;
    });

    const [{result} = {}] = sent;

    const quoted = {
      canceled,
      fee: !result ? undefined : result.payment.bolt11.fee_total_sat,
      orders: orders.size,
      retaining: timers.mock.calls.filter(isRetention).length,
      watched: watched.length,
    };

    deepEqual(quoted, expected, 'Got expected order');

    return;
  });
});
