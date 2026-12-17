const asyncAuto = require('async/auto');
const asyncify = require('async/asyncify');
const asyncReflect = require('async/reflect');
const {getHeight} = require('ln-service');
const {returnResult} = require('asyncjs-util');

const virtualForwardDetails = require('./virtual_forward_details');

const channelFailure = 'temporary_channel_failure';
const feeRateDivisor = BigInt(1e6);
const nodeFailure = 'temporary_node_failure';
const tokensAsMtokens = tokens => BigInt(tokens) * BigInt(1e3);
const unknownPayment = 'unknown_payment_hash';

/** Resolve a forward that is not a virtual channel invoice payment

  {
    accept: <Accept Forward Function>
    cltv_delta: <Invoice Final CLTV Delta Number>
    fee_mtokens: <Routing Fee Millitokens String>
    [fee_rate]: <Virtual Channel Fee Rate PPM Number>
    forward_cltv_delta: <Difference Between In and Out CLTV Height Number>
    hash: <Forward Payment Hash Hex String>
    id: <Invoice Payment Hash Hex String>
    lnd: <Authenticated LND API Object>
    logger: <Winston Logger Object>
    mtokens: <Millitokens to Forward String>
    [onion]: <Onion Packet To Forward Hex String>
    payment: <Invoice Payment Nonce Hex String>
    private_key: <Virtual Node Private Key Hex String>
    reject: <Reject Forward Function>
    timeout: <Forward To Virtual Node CLTV Timeout Height Number>
    tokens: <Invoiced Tokens Number>
    virtual_cltv_delta: <Virtual Channel CLTV Delta Number>
  }

  @returns via cbk or Promise
  {
    is_held: <Forward Is Held As The Payment Bool>
    [shared_secret]: <Virtual Node Onion Shared Secret Hex String>
  }
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!args.accept) {
          return cbk([400, 'ExpectedAcceptFunctionToResolveVirtualForward']);
        }

        if (!args.cltv_delta) {
          return cbk([400, 'ExpectedFinalCltvDeltaToResolveVirtualForward']);
        }

        if (!args.fee_mtokens) {
          return cbk([400, 'ExpectedForwardFeeToResolveVirtualForward']);
        }

        if (args.forward_cltv_delta === undefined) {
          return cbk([400, 'ExpectedForwardDeltaToResolveVirtualForward']);
        }

        if (!args.hash) {
          return cbk([400, 'ExpectedForwardHashToResolveVirtualForward']);
        }

        if (!args.id) {
          return cbk([400, 'ExpectedInvoiceHashToResolveVirtualForward']);
        }

        if (!args.lnd) {
          return cbk([400, 'ExpectedLndToResolveVirtualForward']);
        }

        if (!args.logger) {
          return cbk([400, 'ExpectedLoggerToResolveVirtualForward']);
        }

        if (!args.mtokens) {
          return cbk([400, 'ExpectedForwardAmountToResolveVirtualForward']);
        }

        if (!args.payment) {
          return cbk([400, 'ExpectedPaymentNonceToResolveVirtualForward']);
        }

        if (!args.private_key) {
          return cbk([400, 'ExpectedVirtualKeyToResolveVirtualForward']);
        }

        if (!args.reject) {
          return cbk([400, 'ExpectedRejectFunctionToResolveVirtualForward']);
        }

        if (!args.timeout) {
          return cbk([400, 'ExpectedForwardTimeoutToResolveVirtualForward']);
        }

        if (args.tokens === undefined) {
          return cbk([400, 'ExpectedInvoicedTokensToResolveVirtualForward']);
        }

        if (!args.virtual_cltv_delta) {
          return cbk([400, 'ExpectedVirtualDeltaToResolveVirtualForward']);
        }

        return cbk();
      },

      // Decrypt the onion as the virtual node. A replay of an onion is not
      // looked for: the onion for the virtual node is only reached through
      // the onion for this node, and LND does not take a replay of that
      details: ['validate', asyncify(({}) => {
        try {
          return virtualForwardDetails({
            hash: args.hash,
            onion: args.onion,
            private_key: args.private_key,
          });
        } catch (err) {
          // The forward is not to the virtual node
          return;
        }
      })],

      // Check the forward against the invoice like a receiving node would.
      // A forward is only held as the payment when it passes each check here
      // and the height check that follows
      mismatch: ['details', ({details}, cbk) => {
        // Check 1: exit early when the onion is not for the virtual node key
        if (!details) {
          return cbk();
        }

        const rate = BigInt(args.fee_rate || Number());

        // The virtual channel charges its fee rate and no base fee
        const fee = BigInt(args.mtokens) * rate / feeRateDivisor;

        // Check 2: exit early when the fee to forward over the virtual
        // channel is not paid. The fee is charged by this node, so the
        // forward is failed as this node and not as the virtual node
        if (BigInt(args.fee_mtokens) < fee) {
          return cbk(null, channelFailure);
        }

        // Check 2: exit early as well when the forward does not leave the
        // blocks between its in and out timeouts that the virtual channel
        // asks for, as a node forwarding over a channel would
        if (args.forward_cltv_delta < args.virtual_cltv_delta) {
          return cbk(null, channelFailure);
        }

        // Check 3: exit early when asked to forward on, there are no peers
        if (!details.is_final) {
          return cbk(null, nodeFailure);
        }

        // Check 4: exit early when the onion does not say what amount and
        // timeout to receive. The failure of an unknown payment reports the
        // amount in the onion, so another failure is used
        if (details.mtokens === undefined || details.timeout === undefined) {
          return cbk(null, nodeFailure);
        }

        // Check 5: exit early when the hash of the forward is not the hash
        // of the invoice, as the hash of a probe is not
        if (args.hash !== args.id) {
          return cbk(null, unknownPayment);
        }

        // Check 6: exit early when the onion has another payment nonce
        if (details.payment !== args.payment) {
          return cbk(null, unknownPayment);
        }

        // Check 7: exit early when the payment is in parts: the total in
        // the onion is more than this forward pays. A payment is taken in one
        // part, so that its preimage is not given out for part of it
        if (details.total_mtokens !== details.mtokens) {
          return cbk(null, unknownPayment);
        }

        // Check 7: exit early as well when the payment does not cover the
        // invoice
        if (BigInt(details.total_mtokens) < tokensAsMtokens(args.tokens)) {
          return cbk(null, unknownPayment);
        }

        // Check 8: exit early when the forward is for less than the amount
        // that the onion says the virtual node is to receive
        if (BigInt(args.mtokens) < BigInt(details.mtokens)) {
          return cbk(null, unknownPayment);
        }

        // Check 9: exit early when the forward times out before the timeout
        // that the onion says the virtual node is to receive
        if (args.timeout < details.timeout) {
          return cbk(null, unknownPayment);
        }

        return cbk();
      }],

      // Get the height to check there is time left to take the payment
      getHeight: [
        'details',
        'mismatch',
        asyncReflect(({details, mismatch}, cbk) =>
      {
        // Exit early when the forward is not the payment
        if (!details || !!mismatch) {
          return cbk();
        }

        return getHeight({lnd: args.lnd}, cbk);
      })],

      // Reason to fail the forward as the virtual node
      failure: ['getHeight', 'mismatch', ({getHeight, mismatch}, cbk) => {
        // Exit early when the height is not known: the forward is failed so
        // that the payer can try again, other forwards are still listened for
        if (!!getHeight.error) {
          args.logger.error({failed_to_get_height: getHeight.error});

          return cbk(null, nodeFailure);
        }

        // Exit early when the forward is not the payment
        if (!getHeight.value) {
          return cbk(null, mismatch);
        }

        const height = getHeight.value.current_block_height;

        // Check 10: exit early when the timeout to forward on with leaves
        // less than the final delta of the invoice in blocks: the preimage
        // is not safe to give out for a forward about to expire. This is
        // only checked when the forward arrives
        if (args.timeout < height + args.cltv_delta) {
          return cbk(null, unknownPayment);
        }

        return cbk();
      }],

      // Let LND route a forward that is not to the virtual node
      accept: ['details', ({details}, cbk) => {
        // Exit early when the forward is to the virtual node
        if (!!details) {
          return cbk();
        }

        return args.accept({}).then(() => cbk(), cbk);
      }],

      // Fail the forward, the payer sees the virtual node failing it
      reject: ['details', 'failure', ({details, failure}, cbk) => {
        // Exit early when there is no failure
        if (!failure) {
          return cbk();
        }

        // A forward that could not be failed is not held as the payment.
        // Other forwards are still listened for, as a stream that stopped
        // taking resolutions ends with an error of its own
        const unfailed = err => {
          args.logger.error({failed_to_fail_forward: err});

          return cbk();
        };

        // Exit early when failing the forward as this node
        if (failure === channelFailure) {
          return args.reject({failure_reason: failure})
            .then(() => cbk(), unfailed);
        }

        return args.reject({
          failure_authentication: [details.secret],
          failure_reason: failure,
        })
        .then(() => cbk(), unfailed);
      }],

      // A forward that is not resolved is held as the payment
      payment: [
        'accept',
        'details',
        'failure',
        'reject',
        ({details, failure}, cbk) =>
      {
        // Exit early when the forward was not to the virtual node
        if (!details) {
          return cbk(null, {is_held: false});
        }

        return cbk(null, {is_held: !failure, shared_secret: details.secret});
      }],
    },
    returnResult({reject, resolve, of: 'payment'}, cbk));
  });
};
