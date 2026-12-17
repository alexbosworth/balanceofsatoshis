const EventEmitter = require('node:events');
const {createHash} = require('node:crypto');
const {deepEqual} = require('node:assert').strict;
const {equal} = require('node:assert').strict;
const {rejects} = require('node:assert').strict;
const test = require('node:test');

const {createSignedRequest} = require('ln-service');
const {createUnsignedRequest} = require('ln-service');
const {encodeOnionPacket} = require('bolt04/packets');
const {encodeTlvStream} = require('bolt01');
const {parsePaymentRequest} = require('ln-service');
const {pointFromScalar} = require('tiny-secp256k1');
const {sign} = require('tiny-secp256k1');

const createInvoice = require('./../../offchain/create_invoice');
const {chanInfoResponse} = require('./../fixtures');
const {getInfoResponse} = require('./../fixtures');
const {getNodeInfoResponse} = require('./../fixtures');
const {listChannelsResponse} = require('./../fixtures');
const {versionInfoResponse} = require('./../fixtures');

const bob = '0324653eac434488002cc06bbfb7f10fe18991e35f9fe4302dbea6d23' +
  '53dc0ab1c';
const carol = '027f31ebc5462c1fdce1b737ecff52d37d75dea43ce11c74d25aa2971' +
  '65faa2007';
const erin = '02eec7245d6b7d2ccb30380bfbe2a3648cd7a942653f5aa340edcea1f2' +
  '83686619';
const frank = '02edabbd16b41c8371b92ef2f04c1185b4f03b6dcd52ba9b78d9d7c89' +
  'c8f221145';
const ownKey = Buffer.alloc(32, 1);
const own = Buffer.from(pointFromScalar(ownKey, true)).toString('hex');

const aliases = {[bob]: 'bob', [carol]: 'carol', [erin]: 'erin'};
const blinding = {'25': {is_known: true, is_required: false, name: 'blind'}};
const bobErinChannel = '770000000000000003';
const carolBobChannel = '770000000000000002';
const createdAt = '2026-01-01T00:00:00.000Z';
const erinFrankChannel = '770000000000000004';
const expiresAt = '2100-01-01T00:00:00.000Z';
const ownCarolChannel = '770000000000000001';
const paymentAddr = Buffer.alloc(32, 3);
const secret = Buffer.alloc(32, 4);

const hash = createHash('sha256').update(secret).digest('hex');

const policy = {
  disabled: false,
  fee_base_msat: '1000',
  fee_rate_milli_msat: '100',
  last_update: 1700000000,
  max_htlc_msat: '990000000',
  min_htlc: '1',
  time_lock_delta: 40,
};

const channel = (id, capacity, node1, node2) => ({
  ...chanInfoResponse,
  capacity,
  channel_id: id,
  node1_pub: node1,
  node1_policy: policy,
  node2_pub: node2,
  node2_policy: policy,
});

// Own node - Carol - Bob - Erin - Frank
const graph = {
  [bobErinChannel]: channel(bobErinChannel, '8000000', bob, erin),
  [carolBobChannel]: channel(carolBobChannel, '9000000', bob, carol),
  [erinFrankChannel]: channel(erinFrankChannel, '7000000', erin, frank),
  [ownCarolChannel]: channel(ownCarolChannel, '5000000', carol, own),
};

// The channels of a node in the graph
const channelsOf = key => Object.values(graph).filter(channel => {
  return channel.node1_pub === key || channel.node2_pub === key;
});

// A regular LND invoice for the amount, signed by the own node key
const makeRequest = () => {
  const unsigned = createUnsignedRequest({
    cltv_delta: 80,
    created_at: createdAt,
    description: 'description',
    destination: own,
    expires_at: expiresAt,
    features: [{bit: 8}, {bit: 14}, {bit: 17}],
    id: hash,
    network: 'bitcoin',
    payment: paymentAddr.toString('hex'),
    tokens: 1000,
  });

  const signature = sign(Buffer.from(unsigned.hash, 'hex'), ownKey);

  return createSignedRequest({
    destination: own,
    hrp: unsigned.hrp,
    signature: Buffer.from(signature).toString('hex'),
    tags: unsigned.tags,
  });
};

// A forward on to a node that pays the invoice amount with the payment nonce
const makeForward = ({amount, fee, id, index, key, mtokens}) => {
  const incoming = BigInt(mtokens || '1000000') + BigInt(fee || '1000');

  // The onion says to receive the amount that is forwarded, or another one
  const hex = BigInt(amount || mtokens || '1000000').toString(16);

  const {encoded} = encodeTlvStream({
    records: [
      {type: '2', value: hex.length % 2 ? `0${hex}` : hex},
      {type: '4', value: '0dbba0'},
      {type: '8', value: `${paymentAddr.toString('hex')}0f4240`},
    ],
  });

  const {onion} = encodeOnionPacket({
    data: Buffer.from(id, 'hex'),
    hops: [{
      payload: Buffer.from(encoded, 'hex'),
      public_key: Buffer.from(key, 'hex'),
    }],
  });

  return {
    custom_records: {},
    incoming_amount_msat: incoming.toString(),
    incoming_circuit_key: {chan_id: ownCarolChannel, htlc_id: index || '1'},
    incoming_expiry: 900200,
    onion_blob: onion,
    outgoing_amount_msat: mtokens || '1000000',
    outgoing_expiry: 900100,
    outgoing_requested_chan_id: '885162627466002213',
    payment_hash: Buffer.from(id, 'hex'),
  };
};

const makeLnd = ({addInvoice, interceptor}) => {
  return {
    chain: {
      registerBlockEpochNtfn: ({}) => {
        const emitter = new EventEmitter();

        emitter.cancel = () => {};

        process.nextTick(() => emitter.emit('error', 'err'));

        return emitter;
      },
    },
    default: {
      addInvoice: (args, cbk) => {
        if (!!addInvoice) {
          addInvoice(args);
        }

        return cbk(null, {
          add_index: '1',
          payment_addr: paymentAddr,
          payment_request: makeRequest().request,
          r_hash: Buffer.from(hash, 'hex'),
        });
      },
      getChanInfo: ({chan_id}, cbk) => cbk(null, graph[chan_id]),
      getInfo: ({}, cbk) => {
        return cbk(null, {
          ...getInfoResponse,
          block_height: (interceptor || {}).height || 900000,
          identity_pubkey: own,
        });
      },
      getNodeInfo: ({include_channels, pub_key}, cbk) => {
        const channels = channelsOf(pub_key);

        return cbk(null, {
          ...getNodeInfoResponse,
          channels: !!include_channels ? channels : [],
          node: {
            ...getNodeInfoResponse.node,
            alias: aliases[pub_key] || 'frank',
            features: blinding,
            pub_key,
          },
          num_channels: String(channels.length),
        });
      },
      listChannels: ({}, cbk) => {
        // The forwards that were intercepted and not resolved are pending
        const held = !interceptor ? [] : [...interceptor.pending];

        return cbk(null, {
          channels: [{
            ...listChannelsResponse.channels[0],
            capacity: '5000000',
            chan_id: ownCarolChannel,
            local_balance: '1000000',
            pending_htlcs: held.map(index => ({
              amount: '1000',
              expiration_height: 900200,
              forwarding_channel: '0',
              forwarding_htlc_index: '0',
              hash_lock: Buffer.from(hash, 'hex'),
              htlc_index: index,
              incoming: true,
            })),
            private: false,
            remote_balance: '4000000',
            remote_pubkey: carol,
          }],
        });
      },
      lookupInvoice: ({}, cbk) => {
        return cbk(null, {
          creation_date: '1700000000',
          description_hash: Buffer.alloc(0),
          expiry: '86400',
          features: {},
          htlcs: [],
          memo: 'description',
          payment_addr: paymentAddr,
          payment_request: makeRequest().request,
          r_hash: Buffer.from(hash, 'hex'),
          r_preimage: secret,
          settled: false,
          value: '1000',
          value_msat: '1000000',
        });
      },
    },
    router: {
      htlcInterceptor: ({}) => interceptor,
      subscribeHtlcEvents: ({}) => {
        // LND signals the start of the HTLC events
        setImmediate(() => interceptor.htlcs.emit('data', {
          subscribed_event: {},
        }));

        return interceptor.htlcs;
      },
    },
    version: {getVersion: ({}, cbk) => cbk(null, versionInfoResponse)},
  };
};

// Answer the path selection: peer Carol, then Bob, then Bob is introduction
const selectPath = ({source}, cbk) => {
  const choices = source();

  const bobChannel = choices.find(n => n.name.includes('bob'));

  return cbk({id: !!bobChannel ? bobChannel.value : choices[0].value});
};

const makeArgs = overrides => {
  const args = {
    amount: '1000',
    ask: selectPath,
    description: 'description',
    is_encrypting_hints: true,
    is_selecting_hops: true,
    lnd: makeLnd({}),
    logger: {error: () => {}, info: () => {}},
    request: () => {},
  };

  Object.keys(overrides).forEach(k => args[k] = overrides[k]);

  return args;
};

const tests = [
  {
    args: makeArgs({is_hinting: true, is_selecting_hops: undefined}),
    description: 'Default hints cannot be combined with encrypted hints',
    error: [400, 'CannotUseDefaultHintsAndAlsoEncryptedHints'],
  },
  {
    args: makeArgs({is_selecting_hops: undefined, is_virtual: true}),
    description: 'Virtual channels cannot be combined with encrypted hints',
    error: [400, 'EncryptedHintsUnsupportedWithVirtualChannels'],
  },
  {
    args: makeArgs({amount: '0'}),
    description: 'Encrypted hints require an amount',
    error: [400, 'ExpectedNonZeroInvoiceAmountForEncryptedHints'],
  },
  {
    args: makeArgs({is_selecting_hops: undefined, virtual_fee_rate: 1000}),
    description: 'A receiver fee rate needs a virtual channel or a path',
    error: [400, 'ExpectedVirtualChannelOrSelectedPathForFeeRate'],
  },
  {
    args: makeArgs({
      lnd: (() => {
        const lnd = makeLnd({});

        lnd.default.listChannels = ({}, cbk) => cbk(null, {channels: []});

        return lnd;
      })(),
    }),
    description: 'Encrypted hints selection requires active channels',
    error: [400, 'NoActiveChannelsToSelectAsEncryptedHints'],
  },
];

tests.forEach(({args, description, error}) => {
  return test(description, async () => {
    await rejects(createInvoice(args), error, 'Got expected error');

    return;
  });
});

// Without selecting hops, LND is asked to create the blinded paths itself
test('LND creates blinded paths when hints are not selected', async () => {
  const invoices = [];

  const res = await createInvoice(makeArgs({
    is_selecting_hops: undefined,
    lnd: makeLnd({addInvoice: args => invoices.push(args)}),
  }));

  const [invoice] = invoices;

  equal(invoice.is_blinded, true, 'LND is asked for blinded paths');
  equal(invoice.private, false, 'No private channel hints are requested');
  equal(invoice.value_msat, '1000000', 'Amount is passed to LND');

  equal(res.request.request, makeRequest().request, 'LND request returned');
  equal(res.request.tokens, 1000, 'Got expected tokens');

  return;
});

// Selecting hints with encrypted hints builds a blinded path to the node
test('A selected blinded path is added to the request', async () => {
  const invoices = [];
  const prompts = [];

  const res = await createInvoice(makeArgs({
    ask: (question, cbk) => {
      prompts.push(question.message);

      return selectPath(question, cbk);
    },
    lnd: makeLnd({addInvoice: args => invoices.push(args)}),
  }));

  const [invoice] = invoices;

  equal(invoice.is_blinded, false, 'LND does not make the blinded paths');

  deepEqual(prompts, [
    'Peer to receive the payment through?',
    'Node that relays to carol?',
    'Node that relays to bob?',
  ],
  'Got expected path selection prompts');

  const parsed = parsePaymentRequest({request: res.request.request});

  equal(res.request.tokens, 1000, 'Got expected tokens');
  equal(parsed.tokens, 1000, 'Request is for the invoice amount');
  equal(parsed.id, hash, 'Request is for the LND invoice hash');
  equal(parsed.cltv_delta, 80, 'Request uses the LND final cltv delta');
  equal(parsed.description, 'description', 'Request has the description');
  equal(parsed.expires_at, expiresAt, 'Request expires with the LND invoice');
  equal(parsed.destination !== own, true, 'The node key is not revealed');
  equal(parsed.payment, undefined, 'No payment identifier in the request');
  equal(parsed.routes, undefined, 'No hop hints in the request');

  deepEqual(parsed.features.map(n => n.bit), [8, 17, 262], 'Features');

  const [path] = parsed.paths;

  equal(parsed.paths.length, 1, 'A single blinded path is included');
  equal(path.introduction_node, bob, 'Bob is the introduction node');
  equal(path.hops.length, 4, 'Path has Bob, Carol, own node and padding');
  equal(path.hops[0].relay_key, bob, 'The first hop is the introduction');
  equal(path.cltv_delta, 160, 'Path cltv adds relay deltas to final delta');
  equal(path.base_fee_mtokens, '2001', 'Path base fee is the accumulated fee');
  equal(path.fee_rate, 201, 'Path fee rate is the accumulated rate');
  equal(path.max_htlc_mtokens, '1000000', 'Path max is the invoice amount');
  equal(path.min_htlc_mtokens, '1', 'Path min is the largest relay minimum');

  return;
});

// A selected path longer than the minimum hops count is not padded or refused
test('A long selected blinded path is not padded', async () => {
  const prompts = [];

  // Walk own node - Carol - Bob - Erin - Frank, with Frank as introduction
  const answer = ({source}) => {
    const choices = source();
    const next = ['carol', 'bob', 'erin', 'frank'][prompts.length];

    prompts.push(choices.map(n => n.name));

    const choice = choices.find(n => n.name.includes(`${next}:`));

    return !!choice ? choice.value : 'introduction_node';
  };

  const res = await createInvoice(makeArgs({
    ask: (question, cbk) => cbk({id: answer(question)}),
  }));

  const parsed = parsePaymentRequest({request: res.request.request});

  const [path] = parsed.paths;

  equal(prompts.length, 5, 'Peer, three hops outwards, then done');
  equal(path.introduction_node, frank, 'Frank is the introduction node');
  equal(path.hops.length, 5, 'Frank, Erin, Bob, Carol and own node hops');
  equal(path.cltv_delta, 240, 'Four relaying hops add to the final delta');

  return;
});

// A receiver fee rate is charged by a padding hop on the blinded path
test('A receiver fee is added to a selected blinded path', async () => {
  const res = await createInvoice(makeArgs({virtual_fee_rate: 1000}));

  const [path] = parsePaymentRequest({request: res.request.request}).paths;

  equal(path.hops.length, 4, 'The path is padded to the minimum hops');
  equal(path.base_fee_mtokens, '2001', 'Relay base fees are unchanged');
  equal(path.fee_rate, 1202, 'The receiver fee rate compounds the relay rates');
  equal(path.cltv_delta, 160, 'The receiver fee hop adds no cltv delta');

  return;
});

// A receiver fee takes a padding hop, so the path is capped a hop shorter
test('A receiver fee path is capped to fit in the request', async () => {
  const prompts = [];

  // Try to walk own node - Carol - Bob - Erin - Frank
  const answer = ({message, source}) => {
    const choices = source();
    const next = ['carol', 'bob', 'erin', 'frank'][prompts.length];

    prompts.push(message);

    const choice = choices.find(n => n.name.includes(`${next}:`));

    return !!choice ? choice.value : 'introduction_node';
  };

  const res = await createInvoice(makeArgs({
    ask: (question, cbk) => cbk({id: answer(question)}),
    virtual_fee_rate: 1000,
  }));

  const [path] = parsePaymentRequest({request: res.request.request}).paths;

  deepEqual(prompts, [
    'Peer to receive the payment through?',
    'Node that relays to carol?',
    'Node that relays to bob?',
    'Path is at max length, end at erin?',
  ],
  'The path cannot be extended to Frank when a receiver fee takes a hop');

  equal(path.introduction_node, erin, 'Erin is the introduction node');
  equal(path.hops.length, 5, 'Four real hops and a padding hop for the fee');
  equal(path.cltv_delta, 200, 'Three relaying hops add to the final delta');

  return;
});

// A stream of forwards to intercept that notes the resolutions of forwards.
// A forward is pending until it is resolved, or longer when LND is silent
const makeInterceptor = () => {
  const interceptor = new EventEmitter();

  interceptor.cancel = () => {};
  interceptor.htlcs = new EventEmitter();
  interceptor.pending = new Set();
  interceptor.resolutions = [];

  interceptor.htlcs.cancel = () => {};

  // A forward that is intercepted is pending until LND resolves it
  interceptor.on('data', forward => {
    return interceptor.pending.add(forward.incoming_circuit_key.htlc_id);
  });

  // LND stops holding a forward and reports its final outcome
  interceptor.resolve = ({id, settled}) => {
    interceptor.pending.delete(id);

    return interceptor.htlcs.emit('data', {
      final_htlc_event: {settled, offchain: true},
      incoming_channel_id: ownCarolChannel,
      incoming_htlc_id: id,
      timestamp_ns: '1700000000000000000',
    });
  };

  interceptor.write = (resolution, cbk) => {
    const id = resolution.incoming_circuit_key.htlc_id;

    interceptor.resolutions.push(resolution);

    cbk();

    interceptor.emit('resolution', resolution);

    // Exit early when LND does not resolve the forward on its own
    if (!!interceptor.is_silent || resolution.action === 'RESUME') {
      return;
    }

    return interceptor.resolve({id, settled: resolution.action === 'SETTLE'});
  };

  return interceptor;
};

// Arguments for a virtual channel invoice that runs a payer once it is made
const makeVirtual = ({interceptor, logged, payer}) => makeArgs({
  is_encrypting_hints: undefined,
  is_selecting_hops: undefined,
  is_virtual: true,
  lnd: makeLnd({interceptor}),
  logger: {
    error: () => {},
    info: ({received, request}) => {
      // Exit early when this is not the request to pay
      if (!request) {
        return logged.received = received || logged.received;
      }

      logged.destination = parsePaymentRequest({request}).destination;
      logged.features = parsePaymentRequest({request}).features;

      return payer({key: logged.destination});
    },
  },
});

// A virtual channel invoice fails probes as the virtual node and gets paid
test('A virtual channel invoice answers a probe and is paid', async () => {
  const interceptor = makeInterceptor();
  const logged = {};
  const probe = Buffer.alloc(32, 5).toString('hex');

  // After the probe is failed the payment is sent
  interceptor.once('resolution', () => interceptor.emit('data', makeForward({
    id: hash,
    index: '2',
    key: logged.destination,
  })));

  const res = await createInvoice(makeVirtual({
    interceptor,
    logged,
    payer: ({key}) => {
      // A probe uses a payment hash that is not the invoice payment hash
      return interceptor.emit('data', makeForward({key, id: probe}));
    },
  }));

  const [failed, settled] = interceptor.resolutions;

  deepEqual(res, {is_settled: true}, 'The invoice is paid');
  equal(logged.destination !== own, true, 'The node key is not revealed');
  equal(interceptor.resolutions.length, 2, 'Probe and payment are resolved');
  equal(failed.action, 'FAIL', 'The probe is failed');
  equal(failed.failure_code, undefined, 'The node does not fail the probe');
  equal(failed.failure_message.length, 292, 'The virtual node fails it');
  equal(settled.action, 'SETTLE', 'The payment is settled');
  deepEqual(settled.preimage, secret, 'The payment is settled with preimage');
  equal(logged.received, '0.00001001', 'The amount received is logged');

  deepEqual(
    logged.features.map(n => n.bit).filter(bit => [16, 17].includes(bit)),
    [],
    'The invoice does not say that it takes multiple paths'
  );

  return;
});

// A payment in parts is failed, the payment is taken in one part
test('A virtual channel invoice fails a payment in parts', async () => {
  const interceptor = makeInterceptor();
  const logged = {};

  // After the part is failed the payment is sent in one part
  interceptor.once('resolution', () => interceptor.emit('data', makeForward({
    id: hash,
    index: '2',
    key: logged.destination,
  })));

  const res = await createInvoice(makeVirtual({
    interceptor,
    logged,
    payer: ({key}) => {
      const part = makeForward({key, id: hash, mtokens: '400000'});

      return interceptor.emit('data', part);
    },
  }));

  const [failed, settled] = interceptor.resolutions;

  deepEqual(res, {is_settled: true}, 'The invoice is paid');
  equal(interceptor.resolutions.length, 2, 'Part and payment are resolved');
  equal(failed.action, 'FAIL', 'The part is failed');
  equal(failed.incoming_circuit_key.htlc_id, '1', 'The part is failed');
  equal(failed.failure_message.length, 292, 'The virtual node fails it');
  equal(settled.action, 'SETTLE', 'The payment is settled');
  equal(settled.incoming_circuit_key.htlc_id, '2', 'Only the payment settles');

  return;
});

// A payment that arrives while the payment is being settled is not taken
test('A virtual channel invoice fails a second payment', async () => {
  const interceptor = makeInterceptor();

  // LND keeps the payment pending until the second payment is failed
  interceptor.is_silent = true;

  interceptor.on('resolution', ({action}) => {
    // Exit early when the second payment is failed: the payment resolves
    if (action === 'FAIL') {
      return interceptor.resolve({id: '1', settled: true});
    }

    // The second payment arrives after the payment is sent the preimage
    return interceptor.emit('data', makeForward({
      id: hash,
      index: '2',
      key: interceptor.key,
    }));
  });

  const res = await createInvoice(makeVirtual({
    interceptor,
    logged: {},
    payer: ({key}) => {
      interceptor.key = key;

      return interceptor.emit('data', makeForward({key, id: hash}));
    },
  }));

  const {resolutions} = interceptor;

  const [paid] = resolutions.filter(n => n.action === 'SETTLE');
  const [extra] = resolutions.filter(n => n.action === 'FAIL');

  deepEqual(res, {is_settled: true}, 'The invoice is paid');
  equal(resolutions.length, 2, 'Both payments are resolved');
  equal(paid.incoming_circuit_key.htlc_id, '1', 'The payment is settled');
  equal(extra.incoming_circuit_key.htlc_id, '2', 'The second one is failed');
  equal(extra.failure_message.length, 292, 'The virtual node fails it');

  return;
});

// A payment that arrives after the invoice expired is not taken
test('A virtual channel invoice fails a payment after expiry', async t => {
  const interceptor = makeInterceptor();

  t.mock.timers.enable({apis: ['Date', 'setInterval'], now: Date.now()});

  // After the payment is failed the expiry is noticed
  interceptor.once('resolution', () => t.mock.timers.tick(1000 * 60 * 3));

  const invoice = createInvoice(makeVirtual({
    interceptor,
    logged: {},
    payer: ({key}) => {
      t.mock.timers.setTime(new Date(expiresAt).getTime());

      return interceptor.emit('data', makeForward({key, id: hash}));
    },
  }));

  await rejects(invoice, [408, 'TimedOutWaitingForPayment'], 'Timed out');

  const [failed] = interceptor.resolutions;

  equal(interceptor.resolutions.length, 1, 'The payment is resolved');
  equal(failed.action, 'FAIL', 'The payment is failed');
  equal(failed.failure_message.length, 292, 'The virtual node fails it');

  return;
});

// A payment that cannot be settled is failed back and the stream is canceled
test('A virtual channel invoice releases an unsettled payment', async () => {
  const interceptor = makeInterceptor();
  const canceled = [];
  const failed = [];

  interceptor.cancel = () => canceled.push({});

  // Writes of a settle fail, the stream stays open for other writes
  interceptor.write = (resolution, cbk) => {
    if (resolution.action === 'SETTLE') {
      return cbk(new Error('err'));
    }

    failed.push(resolution);

    return cbk();
  };

  const invoice = createInvoice(makeVirtual({
    interceptor,
    logged: {},
    payer: ({key}) => {
      return interceptor.emit('data', makeForward({key, id: hash}));
    },
  }));

  await rejects(invoice, err => {
    const [code, message, {is_failed_back}] = err;

    equal(code, 503, 'Got error code');
    equal(message, 'FailedToSettleVirtualPayment', 'Got message');
    equal(is_failed_back, true, 'The payment is failed back');

    return true;
  },
  'The invoice is not paid');

  const [payment] = failed;

  equal(failed.length, 1, 'The payment is resolved once');
  equal(payment.action, 'FAIL', 'The payment is failed back');
  equal(payment.failure_message.length, 292, 'The virtual node fails it');
  equal(canceled.length, 1, 'The stream to LND is canceled');

  return;
});

// A settle that LND does not accept ends the stream to LND with an error
test('A virtual channel invoice is not paid when a settle fails', async () => {
  const interceptor = makeInterceptor();
  const logged = {};

  // LND keeps the HTLC of a settle it did not accept pending
  interceptor.is_silent = true;

  // LND ends the stream after it is sent the settle
  interceptor.once('resolution', () => setImmediate(() => {
    return interceptor.emit('error', new Error('SettleRejected'));
  }));

  const invoice = createInvoice(makeVirtual({
    interceptor,
    logged,
    payer: ({key}) => {
      return interceptor.emit('data', makeForward({key, id: hash}));
    },
  }));

  await rejects(invoice, new Error('SettleRejected'), 'Invoice is not paid');

  // Wait for anything that would still be shown
  await new Promise(resolve => setImmediate(resolve));

  const [settle] = interceptor.resolutions;

  equal(settle.action, 'SETTLE', 'A settle was sent');
  equal(logged.received, undefined, 'The payment is not shown as received');

  return;
});

// A payment that LND fails after it was sent the preimage is not received
test('A virtual channel invoice is not paid when LND fails it', async () => {
  const interceptor = makeInterceptor();
  const logged = {};

  interceptor.is_silent = true;

  // LND stops holding the payment, reports it failed, and ends the stream
  interceptor.once('resolution', () => setImmediate(() => {
    interceptor.resolve({id: '1', settled: false});

    // The stream ends after the payment is seen to be no longer pending
    return setTimeout(() => {
      return interceptor.emit('error', new Error('SettleRejected'));
    },
    1500);
  }));

  const invoice = createInvoice(makeVirtual({
    interceptor,
    logged,
    payer: ({key}) => {
      return interceptor.emit('data', makeForward({key, id: hash}));
    },
  }));

  await rejects(invoice, new Error('SettleRejected'), 'Invoice is not paid');

  const [settle] = interceptor.resolutions;

  equal(settle.action, 'SETTLE', 'A settle was sent');
  equal(logged.received, undefined, 'The payment is not shown as received');

  return;
});

// The fee rate of the virtual channel has to be paid to pay the invoice
test('A virtual channel invoice requires its fee to be paid', async () => {
  const interceptor = makeInterceptor();
  const logged = {};

  // After the payment without the fee is failed, the fee is paid
  interceptor.once('resolution', () => interceptor.emit('data', makeForward({
    id: hash,
    index: '2',
    key: logged.destination,
  })));

  const args = makeVirtual({
    interceptor,
    logged,
    payer: ({key}) => {
      const underpaid = makeForward({key, fee: '999', id: hash});

      return interceptor.emit('data', underpaid);
    },
  });

  const res = await createInvoice({...args, virtual_fee_rate: 1000});

  const [failed, settled] = interceptor.resolutions;

  deepEqual(res, {is_settled: true}, 'The invoice is paid');
  equal(interceptor.resolutions.length, 2, 'Both payments are resolved');
  equal(failed.action, 'FAIL', 'The payment without the fee is failed');
  equal(failed.failure_code, 'TEMPORARY_CHANNEL_FAILURE', 'By this node');
  equal(failed.incoming_circuit_key.htlc_id, '1', 'The first one is failed');
  equal(settled.action, 'SETTLE', 'The payment with the fee is settled');
  equal(logged.received, '0.00001001', 'The amount and the fee are received');

  return;
});
