const {deepEqual} = require('node:assert').strict;
const {equal} = require('node:assert').strict;
const {rejects} = require('node:assert').strict;
const test = require('node:test');

const asyncEach = require('async/each');
const asyncRetry = require('async/retry');
const {deleteForwardingReputations} = require('ln-service');
const {getWalletInfo} = require('ln-service');
const {parsePaymentRequest} = require('ln-service');
const {payViaPaymentDetails} = require('ln-service');
const {spawnLightningCluster} = require('ln-docker-daemons');

const {createInvoice} = require('./../../offchain');
const {pay} = require('./../../network');
const {probe} = require('./../../network');

const capacity = 1e6;
const feeRate = 5000;
const interval = 1000;
const isWaiting = err => err.message === 'WaitingForVirtualInvoiceRequest';
const log = () => {};
const maxFee = 1000;
const multiPathFeatureBits = [16, 17];
const payTimes = 10;
const received = '0.00100500';
const size = 2;
const times = 300;
const tokens = 100000;
const virtualChannel = '805x805x805';
const virtualCltvDelta = 18;

// A virtual channel invoice answers probes as the virtual node, requires the
// fee of the virtual channel, and is paid in one part
test(`Probe and pay to a virtual channel invoice`, async () => {
  // The channel is opened with the cluster: Alice -> Bob. Bob receives on a
  // virtual channel
  const {kill, nodes} = await spawnLightningCluster({capacity, size});

  const [alice, bob] = nodes;

  try {
    await asyncRetry({interval, times}, async () => {
      await asyncEach([alice, bob], async ({lnd}) => {
        const wallet = await getWalletInfo({lnd});

        if (!wallet.is_synced_to_chain) {
          throw new Error('WaitingForSync');
        }
      });
    });

    // Start a virtual channel invoice on Bob and wait for its request
    const startInvoice = async () => {
      const messages = [];

      const invoice = createInvoice({
        amount: tokens.toString(),
        ask: () => {},
        description: 'virtual',
        is_virtual: true,
        lnd: bob.lnd,
        logger: {error: log, info: message => messages.push(message)},
        request: () => {},
        virtual_fee_rate: feeRate,
      });

      // An invoice that fails stops the wait for its request
      const failure = {};

      invoice.catch(err => failure.err = err);

      const request = await asyncRetry({
        interval,
        times,
        errorFilter: isWaiting,
      },
      async () => {
        if (!!failure.err) {
          throw new Error(`InvoiceFailed: ${JSON.stringify(failure.err)}`);
        }

        const message = messages.find(n => !!n.request);

        if (!message) {
          throw new Error('WaitingForVirtualInvoiceRequest');
        }

        return message.request;
      });

      return {invoice, messages, request};
    };

    const single = await startInvoice();

    const details = parsePaymentRequest({request: single.request});

    const [[, hint]] = details.routes;

    equal(details.destination !== bob.id, true, 'Bob is not the destination');
    equal(details.tokens, tokens, 'Request is for the invoice amount');
    equal(hint.channel, virtualChannel, 'The virtual channel is hinted');
    equal(hint.fee_rate, feeRate, 'The virtual channel charges the fee rate');

    const logs = [];

    const logger = {error: log, info: line => logs.push(line)};

    // A probe or a payment that finds no route says why in what it logged
    const attempt = async method => {
      const res = await method({
        logger,
        avoid: [],
        lnd: alice.lnd,
        max_fee: maxFee,
        max_paths: 1,
        out: [],
        request: single.request,
      });

      if (!!res.is_failed) {
        throw new Error(`NoRoute: ${JSON.stringify(logs.splice(Number()))}`);
      }

      return res;
    };

    // Alice probes the request: Bob fails the probe as the virtual node
    const probed = await asyncRetry({interval, times: payTimes}, async () => {
      return await attempt(probe);
    });

    equal(probed.probed, tokens, 'The probe found a route for the amount');
    equal(probed.fee, tokens * feeRate / 1e6, 'The probe pays the fee');

    // A payment that does not pay the fee of the virtual channel fails
    const underpaying = payViaPaymentDetails({
      cltv_delta: details.cltv_delta,
      destination: details.destination,
      features: details.features,
      id: details.id,
      lnd: alice.lnd,
      max_fee: maxFee,
      payment: details.payment,
      routes: [[
        {public_key: bob.id},
        {
          base_fee_mtokens: '0',
          channel: virtualChannel,
          cltv_delta: virtualCltvDelta,
          fee_rate: 0,
          public_key: details.destination,
        },
      ]],
      tokens,
    });

    await rejects(underpaying, 'A payment without the fee is not taken');

    equal(
      !!single.messages.find(n => !!n.received),
      false,
      'The invoice is not paid by a payment without the fee'
    );

    // Alice forgets that Bob failed to forward to the virtual node, so that
    // her pathfinding uses the virtual channel again
    await deleteForwardingReputations({lnd: alice.lnd});

    // Alice pays the request in a single part
    const paid = await asyncRetry({interval, times: payTimes}, async () => {
      return await attempt(pay);
    });

    equal(paid.id, details.id, 'The payment is for the invoice hash');
    equal(!!paid.preimage, true, 'The payment preimage was received');

    // The invoice finishes once LND no longer holds the settled payment
    deepEqual(await single.invoice, {is_settled: true}, 'Invoice is paid');

    const [got] = single.messages.filter(n => !!n.received);

    equal(got.received, received, 'Bob received the amount and the fee');

    // The request does not say that it takes multiple paths, so a payer
    // pays it in one part
    equal(
      details.features.some(n => multiPathFeatureBits.includes(n.bit)),
      false,
      'The request does not take multiple paths'
    );
  } catch (err) {
    deepEqual(err, null, 'Expected no error');
  }

  await kill({});

  return;
});
