const {createHash} = require('node:crypto');
const {deepEqual} = require('node:assert').strict;
const {throws} = require('node:assert').strict;
const test = require('node:test');

const {encodeOnionPacket} = require('bolt04/packets');
const {encodeTlvStream} = require('bolt01');
const {pointFromScalar} = require('tiny-secp256k1');
const {pointMultiply} = require('tiny-secp256k1');

const method = require('./../../offchain/virtual_forward_details');

const hash = Buffer.alloc(32, 2).toString('hex');
const nextKey = Buffer.alloc(32, 6);
const nonce = Buffer.alloc(32, 3).toString('hex');
const privateKey = Buffer.alloc(32, 5);
const sessionKey = Buffer.alloc(32, 7);

const publicKey = Buffer.from(pointFromScalar(privateKey, true));

// The shared secret is the hash of the session key times the node key
const secret = createHash('sha256')
  .update(pointMultiply(publicKey, sessionKey, true))
  .digest('hex');

// Payload with the amount, timeout and then the nonce with the total amount
const payload = ({amount, cltv, records}) => {
  const amounts = [
    {type: '2', value: amount || '0f4240'},
    {type: '4', value: cltv || '0dbba0'},
  ];

  const {encoded} = encodeTlvStream({records: amounts.concat(records)});

  return Buffer.from(encoded, 'hex');
};

// Onion that arrives for the virtual node, optionally relaying to a next hop
const makeOnion = ({amount, cltv, next, records}) => {
  const relay = {payload: payload({records: []}), public_key: publicKey};

  const final = {
    payload: payload({amount, cltv, records}),
    public_key: !next ? publicKey : Buffer.from(pointFromScalar(next, true)),
  };

  const {onion} = encodeOnionPacket({
    data: Buffer.from(hash, 'hex'),
    hops: !next ? [final] : [relay, final],
    session_key: sessionKey,
  });

  return onion.toString('hex');
};

const paymentData = [{type: '8', value: `${nonce}0f4240`}];

const makeArgs = overrides => {
  const args = {
    hash,
    onion: makeOnion({records: paymentData}),
    private_key: privateKey.toString('hex'),
  };

  Object.keys(overrides).forEach(k => args[k] = overrides[k]);

  return args;
};

const makeExpected = overrides => {
  const expected = {
    secret,
    is_final: true,
    mtokens: '1000000',
    payment: nonce,
    timeout: 900000,
    total_mtokens: '1000000',
  };

  Object.keys(overrides).forEach(k => expected[k] = overrides[k]);

  return expected;
};

const errors = [
  {
    args: makeArgs({hash: undefined}),
    description: 'A payment hash is required',
    error: 'ExpectedPaymentHashToGetVirtualForwardDetails',
  },
  {
    args: makeArgs({onion: undefined}),
    description: 'An onion is required',
    error: 'ExpectedOnionPacketToGetVirtualForwardDetails',
  },
  {
    args: makeArgs({private_key: undefined}),
    description: 'A private key is required',
    error: 'ExpectedPrivateKeyToGetVirtualForwardDetails',
  },
  {
    args: makeArgs({private_key: nextKey.toString('hex')}),
    description: 'An onion for another node is not decrypted',
    error: 'ExpectedSharedSecretMatchingOnionToDecryptPaymentOnion',
  },
  {
    args: makeArgs({hash: Buffer.alloc(32).toString('hex')}),
    description: 'An onion for another payment hash is not decrypted',
    error: 'ExpectedSharedSecretMatchingOnionToDecryptPaymentOnion',
  },
];

const tests = [
  {
    args: makeArgs({}),
    description: 'Details of a payment to the virtual node are returned',
    expected: makeExpected({}),
  },
  {
    args: makeArgs({
      onion: makeOnion({amount: '010000000000000000', records: paymentData}),
    }),
    description: 'An amount that is too long to be a number is ignored',
    expected: makeExpected({mtokens: undefined}),
  },
  {
    args: makeArgs({
      onion: makeOnion({cltv: '0100000000', records: paymentData}),
    }),
    description: 'A timeout that is too long to be a number is ignored',
    expected: makeExpected({timeout: undefined}),
  },
  {
    args: makeArgs({onion: makeOnion({records: []})}),
    description: 'A payment may have no payment nonce',
    expected: makeExpected({payment: undefined, total_mtokens: undefined}),
  },
  {
    args: makeArgs({onion: makeOnion({records: [{type: '8', value: nonce}]})}),
    description: 'A payment may have a zero total amount',
    expected: makeExpected({total_mtokens: '0'}),
  },
  {
    args: makeArgs({onion: makeOnion({next: nextKey, records: paymentData})}),
    description: 'A forward past the virtual node is not final',
    expected: makeExpected({
      is_final: false,
      payment: undefined,
      total_mtokens: undefined,
    }),
  },
];

errors.forEach(({args, description, error}) => {
  return test(description, () => {
    throws(() => method(args), new Error(error), 'Got expected error');

    return;
  });
});

tests.forEach(({args, description, expected}) => {
  return test(description, () => {
    deepEqual(method(args), expected, 'Got expected result');

    return;
  });
});
