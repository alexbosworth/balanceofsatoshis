const asyncAuto = require('async/auto');
const asyncMap = require('async/map');
const {formatTokens} = require('ln-sync');
const {getChannels} = require('ln-service');
const {getIdentity} = require('ln-service');
const {getOfferInvoice} = require('paid-services');
const {getSyntheticOutIgnores} = require('probing');
const {parseAmount} = require('ln-accounting');
const {parsePaymentRequest} = require('ln-service');
const {returnResult} = require('asyncjs-util');
const {subscribeToMultiPathPay} = require('probing');
const {subscribeToMultiPathProbe} = require('probing');

const {describeRoute} = require('./../display');
const {describeRoutingFailure} = require('./../display');
const {getIgnores} = require('./../routing');
const {getTags} = require('./../tags');
const getOutPeers = require('./get_out_peers');
const {offerInvoiceTries} = require('./constants');
const probeDestination = require('./probe_destination');

const cltvDeltaBuffer = 3;
const {isArray} = Array;
const isOffer = n => !!n && /^lno1/i.test(n);
const isPositive = n => isSafeInteger(n) && n > 0;
const {isSafeInteger} = Number;
const mtokensAsTokens = mtokens => Number(mtokens / BigInt(1e3));
const pathTimeoutMs = 1000 * 60 * 5;
const singlePath = 1;
const tokensAsMtokens = tokens => (BigInt(tokens) * BigInt(1e3)).toString();
const withTotalFee = ({fee, ...res}) => ({total_fee: fee, ...res});

/** Make a payment

  An offer is paid with an invoice that is requested from the offer, and a
  message is sent as the payer note of the invoice request

  {
    avoid: [<Avoid Forwarding Through String>]
    [fs]: {
      getFile: <Read File Contents Function> (path, cbk) => {}
    }
    [in_through]: <Pay In Through Node With Public Key Hex String>
    [is_strict_max_fee]: <Avoid Probing Too-High Fee Routes Bool>
    lnd: <Authenticated LND API Object>
    logger: <Winston Logger Object>
    max_fee: <Max Fee Tokens Number>
    max_paths: <Maximum Paths Number>
    [message]: <Message or Offer Payer Note String>
    out: [<Out Through Peer With Public Key, Alias, or Tag String>]
    [out_filters]: [<Out Through Peer Filter Formula String>]
    request: <BOLT 11 Payment Request or BOLT 12 Offer String>
    [tokens]: <Amount To Pay An Offer String>
  }
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!isArray(args.avoid)) {
          return cbk([400, 'ExpectedAvoidArrayToPayPaymentRequest']);
        }

        if (!args.lnd) {
          return cbk([400, 'ExpectedAuthenticatedLndToPayPaymentRequest']);
        }

        if (!args.logger) {
          return cbk([400, 'ExpectedWinstonLoggerToPayPaymentRequest']);
        }

        if (args.max_fee === undefined) {
          return cbk([400, 'ExpectedMaxFeeToleranceToPayPaymentRequest']);
        }

        if (!args.max_paths) {
          return cbk([400, 'ExpectedMaxPathsCountToPayPaymentRequest']);
        }

        if (!isArray(args.out)) {
          return cbk([400, 'ExpectedArrayOfOutPeersToStartProbe']);
        }

        if (!args.request) {
          return cbk([400, 'ExpectedBolt11PaymentRequestToPayPaymentRequest']);
        }

        // Exit early when paying an offer, which is checked getting an invoice
        if (isOffer(args.request)) {
          // An offer is paid over blinded paths, so a single path is used
          if (args.max_paths !== singlePath) {
            return cbk([501, 'MultiPathPayNotSupportedWithBlindedPaths']);
          }

          return cbk();
        }

        // A payment request has its amount, an amount is only for an offer
        if (!!args.tokens) {
          return cbk([400, 'UnexpectedAmountToPayPaymentRequest']);
        }

        try {
          parsePaymentRequest({request: args.request});
        } catch (err) {
          return cbk([400, 'ExpectedValidPaymentRequestToPay', {err}]);
        }

        if (parsePaymentRequest({request: args.request}).is_expired) {
          return cbk([400, 'PaymentRequestExpired']);
        }

        if (!BigInt(parsePaymentRequest({request: args.request}).mtokens)) {
          return cbk([400, 'UseSendToPayZeroAmountPaymentRequests']);
        }

        return cbk();
      },

      // Get channels for figuring out avoid flags
      getChannels: ['validate', ({}, cbk) => {
        // Exit early when there are no avoids
        if (!args.avoid.length) {
          return cbk();
        }

        return getChannels({lnd: args.lnd}, cbk);
      }],

      // Get the node public key
      getIdentity: ['validate', ({}, cbk) => {
        // Exit early when there are no avoids
        if (!args.avoid.length) {
          return cbk();
        }

        return getIdentity({lnd: args.lnd}, cbk);
      }],

      // Find public keys to pay out through
      getOuts: ['validate', ({}, cbk) => {
        return getOutPeers({
          filters: args.out_filters,
          fs: args.fs,
          lnd: args.lnd,
          out: args.out,
        },
        cbk);
      }],

      // Get tags for figuring out avoid flags
      getTags: ['validate', ({}, cbk) => {
        // Exit early when there are no avoids
        if (!args.avoid.length) {
          return cbk();
        }

        return getTags({fs: args.fs}, cbk);
      }],

      // Parse the amount to pay an offer
      tokens: ['validate', ({}, cbk) => {
        // Exit early when there is no amount to pay
        if (!args.tokens) {
          return cbk();
        }

        try {
          parseAmount({amount: args.tokens});
        } catch (err) {
          return cbk([400, err.message]);
        }

        const {tokens} = parseAmount({amount: args.tokens});

        if (!isPositive(tokens)) {
          return cbk([400, 'ExpectedPositiveAmountToPayOffer']);
        }

        return cbk(null, tokens);
      }],

      // Get base ignores
      getBaseIgnores: [
        'getChannels',
        'getIdentity',
        'getOuts',
        'getTags',
        ({getChannels, getIdentity, getOuts, getTags}, cbk) =>
      {
        // Exit early when there are no avoids
        if (!args.avoid.length) {
          return cbk(null, {ignore: []});
        }

        const [out, ...otherOuts] = getOuts.public_keys;

        return getIgnores({
          avoid: args.avoid,
          channels: getChannels.channels,
          in_through: args.in_through,
          lnd: args.lnd,
          logger: args.logger,
          out_through: !otherOuts.length ? out : undefined,
          public_key: getIdentity.public_key,
          tags: getTags.tags,
        },
        cbk);
      }],

      // Get synthetic ignores to approximate out
      getIgnores: [
        'getBaseIgnores',
        'getOuts',
        ({getBaseIgnores, getOuts}, cbk) =>
      {
        // Exit early when not doing a multi-path
        if (args.max_paths === singlePath) {
          return cbk();
        }

        // Exit early when there is no outbound restriction
        if (!getOuts.public_keys.length) {
          return cbk(null, {ignore: getBaseIgnores.ignore});
        }

        return getSyntheticOutIgnores({
          ignore: getBaseIgnores.ignore,
          lnd: args.lnd,
          out: getOuts.public_keys,
        },
        cbk);
      }],

      // Get an invoice to pay for an offer
      getOfferInvoice: [
        'getBaseIgnores',
        'getOuts',
        'tokens',
        ({tokens}, cbk) =>
      {
        // Exit early when paying a payment request
        if (!isOffer(args.request)) {
          return cbk();
        }

        args.logger.info({requesting_invoice_for_offer: true});

        return getOfferInvoice({
          lnd: args.lnd,
          mtokens: !tokens ? undefined : tokensAsMtokens(tokens),
          offer: args.request,
          payer_note: args.message,
          // An offer that does not answer in time is asked again
          resending: n => args.logger.info({asking_offer_again: n}),
          tries: offerInvoiceTries,
        },
        cbk);
      }],

      // Make single-path payment
      singlePathPay: [
        'getBaseIgnores',
        'getOfferInvoice',
        'getOuts',
        ({getBaseIgnores, getOfferInvoice, getOuts}, cbk) =>
      {
        // Exit early when doing a multi-path
        if (args.max_paths !== singlePath) {
          return cbk();
        }

        // An offer is paid with its invoice, which has the message as a note
        const isInvoice = !!getOfferInvoice;

        return probeDestination({
          fs: args.fs,
          ignore: getBaseIgnores.ignore,
          in_through: args.in_through,
          invoice: getOfferInvoice,
          is_real_payment: true,
          is_strict_max_fee: args.is_strict_max_fee,
          logger: args.logger,
          lnd: args.lnd,
          max_fee: args.max_fee,
          message: isInvoice ? undefined : args.message,
          out_through: getOuts.public_keys,
          request: isInvoice ? undefined : args.request,
        },
        cbk);
      }],

      // Get liquidity information for a multi path payment
      multiPathProbe: ['getIgnores', ({getIgnores}, cbk) => {
        // Exit early when doing a single path
        if (args.max_paths === singlePath) {
          return cbk();
        }

        if (!!args.is_strict_max_fee) {
          return cbk([501, 'StrictMaxFeeNotSupportedWithMultiPathPayments']);
        }

        if (!!args.message) {
          return cbk([501, 'MessageSendingNotSupportedWithMultiPathPayments']);
        }

        const paths = [];
        const request = parsePaymentRequest({request: args.request});

        // Multi-path payments look for paths to a destination, not to paths
        if (!!request.paths) {
          return cbk([501, 'MultiPathPayNotSupportedWithBlindedPaths']);
        }

        const sub = subscribeToMultiPathProbe({
          cltv_delta: request.cltv_delta,
          destination: request.destination,
          features: request.features,
          ignore: getIgnores.ignore,
          incoming_peer: args.in_through,
          lnd: args.lnd,
          max_paths: args.max_paths,
          path_timeout_ms: pathTimeoutMs,
          routes: args.routes,
        });

        sub.on('error', err => cbk(err));

        sub.on('evaluating', ({tokens}) => {
          return args.logger.info({evaluating: tokens});
        });

        sub.on('failure', () => {
          return cbk([503, 'FailedToFindAnyPathsToDestination']);
        });

        sub.on('path', path => {
          paths.push(path);

          const liquidity = paths.reduce((m, n) => m + n.liquidity, Number());

          return args.logger.info({
            found_liquidity: formatTokens({tokens: liquidity}).display,
            found_paths: paths.length,
            requested_amount: formatTokens({tokens: request.tokens}).display,
          });
        });

        sub.on('probing', async ({route}) => {
          const {description} = await describeRoute({route, lnd: args.lnd});

          return args.logger.info({probing: description});
        });

        sub.on('routing_failure', async failure => {
          const {description} = await describeRoutingFailure({
            index: failure.index,
            lnd: args.lnd,
            reason: failure.reason,
            route: failure.route,
          });

          return args.logger.info({failure: description});
        });

        sub.on('success', ({paths}) => {
          const liquidity = paths.reduce((m, n) => m + n.liquidity, Number());

          if (request.tokens > liquidity) {
            return cbk([503, 'FailedToFindEnoughLiquidityOnPathsToPay']);
          }

          return cbk(null, {paths});
        });

        return;
      }],

      // Execute multi-path payment
      multiPathPay: ['multiPathProbe', ({multiPathProbe}, cbk) => {
        // Exit early when doing a single path
        if (args.max_paths === singlePath) {
          return cbk();
        }

        const request = parsePaymentRequest({request: args.request});

        // Check that the payment is not expired
        if (request.is_expired) {
          return cbk([400, 'PaymentRequestExpired']);
        }

        // Check that the destination supports multi-path
        if (!request.payment) {
          return cbk([400, 'PaymentDestinationDoesNotSupportMultiPath']);
        }

        const sub = subscribeToMultiPathPay({
          cltv_delta: request.cltv_delta + cltvDeltaBuffer,
          destination: request.destination,
          id: request.id,
          lnd: args.lnd,
          max_fee: args.max_fee,
          mtokens: request.mtokens,
          paths: multiPathProbe.paths,
          payment: request.payment,
          routes: request.routes,
        });

        sub.on('error', err => cbk(err));

        sub.on('failure', () => {
          return cbk([503, 'FailedToPayPaymentRequest']);
        });

        sub.on('paid', ({secret}) => args.logger.info({proof: secret}));

        sub.on('paying', async ({route}) => {
          const {description} = await describeRoute({route, lnd: args.lnd});

          return args.logger.info({
            amount: route.tokens,
            paying: description,
          });
        });

        sub.on('routing_failure', async ({index, reason, route}) => {
          if (reason === 'MppTimeout') {
            return;
          }

          const {description} = await describeRoutingFailure({
            index,
            reason,
            route,
            lnd: args.lnd,
          });

          return args.logger.info({failure: description});
        });

        sub.on('success', async ({routes}) => {
          const fees = routes
            .map(n => BigInt(n.fee_mtokens))
            .reduce((sum, n) => sum + n, BigInt(Number()));

          const paid = routes
            .map(n => BigInt(n.mtokens))
            .reduce((sum, n) => sum + n, BigInt(Number()));

          const feeTokens = mtokensAsTokens(fees);
          const paidTokens = mtokensAsTokens(paid);
          const [{secret}] = routes;

          const paths = await asyncMap(routes, async route => {
            const fee = formatTokens({tokens: route.fee}).display;
            const {description} = await describeRoute({route, lnd: args.lnd});

            return {
              path: description,
              fee: !!route.fee ? fee : undefined,
              paid: formatTokens({tokens: route.tokens}).display,
            };
          });

          const totalFees = formatTokens({tokens: feeTokens}).display;

          return cbk(null, {
            paths,
            payment_proof: secret,
            total_fees: !!feeTokens ? totalFees : undefined,
            total_paid: formatTokens({tokens: paidTokens}).display,
          });
        });

        return;
      }],

      // Final payment details
      payment: [
        'getOfferInvoice',
        'multiPathPay',
        'singlePathPay',
        ({getOfferInvoice, multiPathPay, singlePathPay}, cbk) =>
      {
        const payment = singlePathPay || multiPathPay;

        // Exit early when the payment was not through a blinded path
        if (!payment || payment.blinded_path_fee === undefined) {
          return cbk(null, payment);
        }

        // The fee of a blinded path payment is a total including the path fee
        const paid = withTotalFee(payment);

        // Exit early when the payment was not for an offer
        if (!getOfferInvoice) {
          return cbk(null, paid);
        }

        // The invoice and payer key of a paid offer are kept to prove payment
        return cbk(null, {
          ...paid,
          invoice: getOfferInvoice.invoice,
          payer_key_index: getOfferInvoice.payer_key_index,
        });
      }],
    },
    returnResult({reject, resolve, of: 'payment'}, cbk));
  });
};
