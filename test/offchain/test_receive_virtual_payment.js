const {createHash} = require('node:crypto');
const {deepEqual} = require('node:assert').strict;
const EventEmitter = require('node:events');
const {rejects} = require('node:assert').strict;
const test = require('node:test');

const {encodeOnionPacket} = require('bolt04/packets');
const {encodeTlvStream} = require('bolt01');
const {pointFromScalar} = require('tiny-secp256k1');

const {getInfoResponse} = require('./../fixtures');
const {listChannelsResponse} = require('./../fixtures');
const method = require('./../../offchain/receive_virtual_payment');

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const nonce = Buffer.alloc(32, 3).toString('hex');
const preimage = Buffer.alloc(32, 4);
const privateKey = Buffer.alloc(32, 5);
const sessionKey = Buffer.alloc(32, 7);

const hash = createHash('sha256').update(preimage).digest();

// A forward that LND asks about: the payment of 1,000 tokens, or a part of it
// when the onion says to receive less than the total of 1,000 tokens
const makeForward = ({amount}) => {
  // Payload with the amount, timeout, then the nonce and total amount
  const {encoded} = encodeTlvStream({
    records: [
      {type: '2', value: amount || '0f4240'},
      {type: '4', value: '0dbba0'},
      {type: '8', value: `${nonce}0f4240`},
    ],
  });

  // Onion of the payment as it arrives for the virtual node
  const {onion} = encodeOnionPacket({
    data: hash,
    hops: [{
      payload: Buffer.from(encoded, 'hex'),
      public_key: Buffer.from(pointFromScalar(privateKey, true)),
    }],
    session_key: sessionKey,
  });

  return {
    custom_records: {},
    incoming_amount_msat: '1000000',
    incoming_circuit_key: {chan_id: '1', htlc_id: '0'},
    incoming_expiry: 900098,
    onion_blob: onion,
    outgoing_amount_msat: '1000000',
    outgoing_expiry: 900080,
    outgoing_requested_chan_id: '2',
    payment_hash: hash,
  };
};

// LND with streams of forward requests and of HTLC events to emit on. The
// forward is pending on its channel until it is resolved, and LND reports
// its outcome
const makeLnd = ({}) => {
  const events = new EventEmitter();
  const requests = new EventEmitter();
  const subscribed = {};
  const written = [];

  // LND starting to send HTLC events can be waited on
  subscribed.started = new Promise(resolve => subscribed.resolve = resolve);

  events.cancel = () => {};
  requests.cancel = () => {};

  requests.write = (message, cbk) => {
    written.push(message.action);

    setImmediate(() => events.emit('data', {
      final_htlc_event: {offchain: true, settled: message.action === 'SETTLE'},
      incoming_channel_id: '1',
      incoming_htlc_id: '0',
      timestamp_ns: '1700000000000000000',
    }));

    return !!cbk ? cbk() : undefined;
  };

  return {
    events,
    requests,
    subscribed,
    written,
    default: {
      getInfo: ({}, cbk) => {
        return cbk(null, {...getInfoResponse, block_height: 900000});
      },
      listChannels: ({}, cbk) => cbk(null, {
        channels: [{
          ...listChannelsResponse.channels[0],
          pending_htlcs: !!written.length ? [] : [{
            amount: '1000',
            expiration_height: 900098,
            forwarding_channel: '0',
            forwarding_htlc_index: '0',
            hash_lock: hash,
            htlc_index: '0',
            incoming: true,
          }],
        }],
      }),
    },
    router: {
      htlcInterceptor: ({}) => requests,
      subscribeHtlcEvents: ({}) => {
        // LND signals the start of the HTLC events
        setImmediate(() => {
          events.emit('data', {subscribed_event: {}});

          return subscribed.resolve();
        });

        return events;
      },
    },
  };
};

// Arguments to receive the payment of the forward
const makePayment = ({expires}) => makeArgs({
  amount: '1000',
  cltv_delta: 80,
  expires_at: new Date(Date.now() + expires).toISOString(),
  id: hash.toString('hex'),
  lnd: makeLnd({}),
  payment: nonce,
  private_key: privateKey.toString('hex'),
  secret: preimage.toString('hex'),
  tokens: 1000,
});

const makeArgs = overrides => {
  const args = {
    expires_at: '2100-01-01T00:00:00.000Z',
    lnd: {},
    logger: {error: () => {}, info: () => {}},
  };

  Object.keys(overrides).forEach(k => args[k] = overrides[k]);

  return args;
};

const tests = [
  {
    args: makeArgs({expires_at: undefined}),
    description: 'An invoice expiry date is required',
    error: [400, 'ExpectedInvoiceExpiryToReceiveVirtualPayment'],
  },
  {
    args: makeArgs({lnd: undefined}),
    description: 'LND is required',
    error: [400, 'ExpectedLndToReceiveVirtualPayment'],
  },
  {
    args: makeArgs({logger: undefined}),
    description: 'A logger is required',
    error: [400, 'ExpectedLoggerToReceiveVirtualPayment'],
  },
];

tests.forEach(({args, description, error}) => {
  return test(description, async () => {
    await rejects(method(args), error, 'Got expected error');

    return;
  });
});

// A payment is taken when it arrives
test('A payment is settled when it arrives', async () => {
  const args = makePayment({expires: 1000 * 60});

  const receiving = method(args);

  // The payment arrives once LND is sending HTLC events
  await args.lnd.subscribed.started;

  args.lnd.requests.emit('data', makeForward({}));

  await receiving;

  deepEqual(args.lnd.written, ['SETTLE'], 'The payment is settled');

  return;
});

// A payment that comes in parts is not taken
test('A part of a payment in parts is failed', async () => {
  const args = makePayment({expires: 1000 * 60});

  const receiving = method(args);

  // The onion says to receive half of the total
  args.lnd.requests.emit('data', makeForward({amount: '07a120'}));

  await delay(100);

  deepEqual(args.lnd.written, ['FAIL'], 'The part is failed back');

  // Stop listening for another payment
  args.lnd.requests.emit('error', new Error('err'));

  await rejects(receiving, new Error('err'), 'The receiving ends');

  return;
});

// A payment that arrives after the invoice expired is not taken
test('A payment after the invoice expired is failed', async () => {
  const args = makePayment({expires: 100});

  const receiving = method(args);

  await delay(200);

  args.lnd.requests.emit('data', makeForward({}));

  await delay(100);

  deepEqual(args.lnd.written, ['FAIL'], 'The payment is failed back');

  // Stop listening, the expiry is noticed on the next check
  args.lnd.requests.emit('error', new Error('err'));

  await rejects(receiving, new Error('err'), 'The receiving ends');

  return;
});
