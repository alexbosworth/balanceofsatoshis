const {createHash} = require('node:crypto');
const {deepEqual} = require('node:assert').strict;
const {rejects} = require('node:assert').strict;
const test = require('node:test');

const {encodeOnionPacket} = require('bolt04/packets');
const {encodeTlvStream} = require('bolt01');
const {pointFromScalar} = require('tiny-secp256k1');
const {pointMultiply} = require('tiny-secp256k1');

const {getInfoResponse} = require('./../fixtures');
const method = require('./../../offchain/resolve_virtual_forward');

const nextKey = Buffer.alloc(32, 6);
const nonce = Buffer.alloc(32, 3).toString('hex');
const preimage = Buffer.alloc(32, 4);
const privateKey = Buffer.alloc(32, 5);
const probeHash = Buffer.alloc(32, 2).toString('hex');
const sessionKey = Buffer.alloc(32, 7);

const hash = createHash('sha256').update(preimage).digest('hex');
const publicKey = Buffer.from(pointFromScalar(privateKey, true));

// The shared secret is the hash of the session key times the node key
const secret = createHash('sha256')
  .update(pointMultiply(publicKey, sessionKey, true))
  .digest('hex');

// Payload with the amount, timeout and then the nonce with the total amount
const payload = ({amount, bare, payment, total}) => {
  const data = {
    type: '8',
    value: `${payment || nonce}${total || '0f4240'}`,
  };

  // A bare payload does not say what amount and timeout to receive
  const {encoded} = encodeTlvStream({
    records: !!bare ? [data] : [
      {type: '2', value: amount || '0f4240'},
      {type: '4', value: '0dbba0'},
      data,
    ],
  });

  return Buffer.from(encoded, 'hex');
};

// Onion that arrives for a node, optionally relaying to a next hop
const makeOnion = ({amount, bare, id, key, next, payment, total}) => {
  const final = {
    payload: payload({amount, bare, payment, total}),
    public_key: Buffer.from(pointFromScalar(next || key || privateKey, true)),
  };

  const {onion} = encodeOnionPacket({
    data: Buffer.from(id || hash, 'hex'),
    hops: !next ? [final] : [{...final, public_key: publicKey}, final],
    session_key: sessionKey,
  });

  return onion.toString('hex');
};

// LND at a chain height
const makeLnd = ({height}) => {
  return {
    default: {
      getInfo: ({}, cbk) => {
        return cbk(null, {...getInfoResponse, block_height: height || 900000});
      },
    },
  };
};

const makeArgs = overrides => {
  const resolved = [];

  const args = {
    hash,
    resolved,
    accept: async n => resolved.push({accept: n}),
    cltv_delta: 80,
    fee_mtokens: '0',
    forward_cltv_delta: 18,
    id: hash,
    lnd: makeLnd({}),
    logger: {error: n => resolved.push({error: n})},
    mtokens: '1000000',
    onion: makeOnion({}),
    payment: nonce,
    private_key: privateKey.toString('hex'),
    reject: async n => resolved.push({reject: n}),
    timeout: 900080,
    tokens: 1000,
    virtual_cltv_delta: 18,
  };

  Object.keys(overrides).forEach(k => args[k] = overrides[k]);

  return args;
};

const makeExpected = overrides => {
  const expected = {
    resolved: [],
    result: {is_held: true, shared_secret: secret},
  };

  Object.keys(overrides).forEach(k => expected[k] = overrides[k]);

  return expected;
};

// A failure is authenticated as coming from the virtual node
const failed = ({reason}) => makeExpected({
  resolved: [{
    reject: {failure_authentication: [secret], failure_reason: reason},
  }],
  result: {is_held: false, shared_secret: secret},
});

// A forward that is not to the virtual node is resumed
const left = makeExpected({
  resolved: [{accept: {}}],
  result: {is_held: false},
});

const errors = [
  {
    args: makeArgs({accept: undefined}),
    description: 'An accept function is required',
    error: [400, 'ExpectedAcceptFunctionToResolveVirtualForward'],
  },
  {
    args: makeArgs({cltv_delta: undefined}),
    description: 'A final CLTV delta is required',
    error: [400, 'ExpectedFinalCltvDeltaToResolveVirtualForward'],
  },
  {
    args: makeArgs({fee_mtokens: undefined}),
    description: 'A forward fee is required',
    error: [400, 'ExpectedForwardFeeToResolveVirtualForward'],
  },
  {
    args: makeArgs({forward_cltv_delta: undefined}),
    description: 'A forward CLTV delta is required',
    error: [400, 'ExpectedForwardDeltaToResolveVirtualForward'],
  },
  {
    args: makeArgs({hash: undefined}),
    description: 'A forward hash is required',
    error: [400, 'ExpectedForwardHashToResolveVirtualForward'],
  },
  {
    args: makeArgs({id: undefined}),
    description: 'An invoice hash is required',
    error: [400, 'ExpectedInvoiceHashToResolveVirtualForward'],
  },
  {
    args: makeArgs({lnd: undefined}),
    description: 'LND is required',
    error: [400, 'ExpectedLndToResolveVirtualForward'],
  },
  {
    args: makeArgs({logger: undefined}),
    description: 'A logger is required',
    error: [400, 'ExpectedLoggerToResolveVirtualForward'],
  },
  {
    args: makeArgs({mtokens: undefined}),
    description: 'A forward amount is required',
    error: [400, 'ExpectedForwardAmountToResolveVirtualForward'],
  },
  {
    args: makeArgs({payment: undefined}),
    description: 'An invoice payment nonce is required',
    error: [400, 'ExpectedPaymentNonceToResolveVirtualForward'],
  },
  {
    args: makeArgs({private_key: undefined}),
    description: 'A virtual node key is required',
    error: [400, 'ExpectedVirtualKeyToResolveVirtualForward'],
  },
  {
    args: makeArgs({reject: undefined}),
    description: 'A reject function is required',
    error: [400, 'ExpectedRejectFunctionToResolveVirtualForward'],
  },
  {
    args: makeArgs({timeout: undefined}),
    description: 'A forward timeout is required',
    error: [400, 'ExpectedForwardTimeoutToResolveVirtualForward'],
  },
  {
    args: makeArgs({tokens: undefined}),
    description: 'Invoiced tokens are required',
    error: [400, 'ExpectedInvoicedTokensToResolveVirtualForward'],
  },
  {
    args: makeArgs({virtual_cltv_delta: undefined}),
    description: 'A virtual channel CLTV delta is required',
    error: [400, 'ExpectedVirtualDeltaToResolveVirtualForward'],
  },
];

const heightError = [503, 'GetWalletInfoErr', {err: 'err'}];

// A failure of the node is authenticated as coming from the virtual node
const nodeFailure = {
  reject: {
    failure_authentication: [secret],
    failure_reason: 'temporary_node_failure',
  },
};

// A forward that does not pay the fee is failed as the forwarding node
const underpaid = makeExpected({
  resolved: [{reject: {failure_reason: 'temporary_channel_failure'}}],
  result: {is_held: false, shared_secret: secret},
});

const tests = [
  {
    args: makeArgs({
      hash: probeHash,
      onion: makeOnion({id: probeHash}),
      reject: async () => { throw [503, 'RejectFailed']; },
    }),
    description: 'A forward that cannot be failed is logged and not held',
    expected: makeExpected({
      resolved: [{error: {failed_to_fail_forward: [503, 'RejectFailed']}}],
      result: failed({reason: 'unknown_payment_hash'}).result,
    }),
  },
  {
    args: makeArgs({
      fee_rate: 1000,
      reject: async () => { throw [503, 'RejectFailed']; },
    }),
    description: 'An underpaid forward that cannot be failed is logged',
    expected: makeExpected({
      resolved: [{error: {failed_to_fail_forward: [503, 'RejectFailed']}}],
      result: underpaid.result,
    }),
  },
  {
    args: makeArgs({lnd: {default: {getInfo: ({}, cbk) => cbk('err')}}}),
    description: 'A payment is failed when the height cannot be looked up',
    expected: makeExpected({
      resolved: [{error: {failed_to_get_height: heightError}}, nodeFailure],
      result: failed({reason: 'temporary_node_failure'}).result,
    }),
  },
  {
    args: makeArgs({forward_cltv_delta: 17}),
    description: 'A payment with too few blocks to forward is failed',
    expected: underpaid,
  },
  {
    args: makeArgs({forward_cltv_delta: 40}),
    description: 'A payment with more blocks to forward than asked is held',
    expected: makeExpected({}),
  },
  {
    args: makeArgs({}),
    description: 'A payment to the invoice is held',
    expected: makeExpected({}),
  },
  {
    args: makeArgs({fee_mtokens: '1000', fee_rate: 1000}),
    description: 'A payment that pays the virtual channel fee is held',
    expected: makeExpected({}),
  },
  {
    args: makeArgs({fee_mtokens: '999', fee_rate: 1000}),
    description: 'A payment paying less than the fee is failed by this node',
    expected: underpaid,
  },
  {
    args: makeArgs({
      fee_mtokens: '999',
      fee_rate: 1000,
      hash: probeHash,
      onion: makeOnion({id: probeHash}),
    }),
    description: 'A probe that pays less than the fee is failed by this node',
    expected: underpaid,
  },
  {
    args: makeArgs({onion: undefined}),
    description: 'A forward without an onion is left to LND',
    expected: left,
  },
  {
    args: makeArgs({onion: makeOnion({key: nextKey})}),
    description: 'A forward that is not to the virtual node is left to LND',
    expected: left,
  },
  {
    args: makeArgs({hash: probeHash, onion: makeOnion({id: probeHash})}),
    description: 'A probe is failed as an unknown payment',
    expected: failed({reason: 'unknown_payment_hash'}),
  },
  {
    args: makeArgs({onion: makeOnion({payment: probeHash})}),
    description: 'A payment with the wrong payment nonce is failed',
    expected: failed({reason: 'unknown_payment_hash'}),
  },
  {
    args: makeArgs({onion: makeOnion({total: '0f423f'})}),
    description: 'A payment of too small a total amount is failed',
    expected: failed({reason: 'unknown_payment_hash'}),
  },
  {
    args: makeArgs({onion: makeOnion({next: nextKey})}),
    description: 'A forward past the virtual node is failed by the node',
    expected: failed({reason: 'temporary_node_failure'}),
  },
  {
    args: makeArgs({onion: makeOnion({bare: true})}),
    description: 'An onion with no amount or timeout to receive is failed',
    expected: failed({reason: 'temporary_node_failure'}),
  },
  {
    args: makeArgs({mtokens: '999999'}),
    description: 'A forward of less than the amount in the onion is failed',
    expected: failed({reason: 'unknown_payment_hash'}),
  },
  {
    args: makeArgs({
      mtokens: '1000',
      onion: makeOnion({amount: '04b0', total: '03e8'}),
      tokens: 1,
    }),
    description: 'An onion amount that is not its total is failed',
    expected: failed({reason: 'unknown_payment_hash'}),
  },
  {
    args: makeArgs({lnd: {}, timeout: 899999}),
    description: 'A forward that times out before the onion says is failed',
    expected: failed({reason: 'unknown_payment_hash'}),
  },
  {
    args: makeArgs({onion: makeOnion({amount: '061a80'})}),
    description: 'A part of a payment in multiple parts is failed',
    expected: failed({reason: 'unknown_payment_hash'}),
  },
  {
    args: makeArgs({mtokens: '1000500'}),
    description: 'A payment that forwards more than its onion says is held',
    expected: makeExpected({}),
  },
  {
    args: makeArgs({timeout: 900079}),
    description: 'A payment that times out too soon is failed',
    expected: failed({reason: 'unknown_payment_hash'}),
  },
  {
    args: makeArgs({lnd: makeLnd({height: 900001})}),
    description: 'A payment is failed when the chain height moved up',
    expected: failed({reason: 'unknown_payment_hash'}),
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

    deepEqual({result, resolved: args.resolved}, expected, 'Got result');

    return;
  });
});
