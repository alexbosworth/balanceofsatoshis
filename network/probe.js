const asyncAuto = require('async/auto');
const asyncWhilst = require('async/whilst');
const {formatTokens} = require('ln-sync');
const {getChannel} = require('ln-service');
const {getChannels} = require('ln-service');
const {getIdentity} = require('ln-service');
const {getNode} = require('ln-service');
const {getOfferInvoice} = require('paid-services');
const {getSyntheticOutIgnores} = require('probing');
const {getWalletVersion} = require('ln-service');
const {parseAmount} = require('ln-accounting');
const {parsePaymentRequest} = require('ln-service');
const {returnResult} = require('asyncjs-util');
const {subscribeToMultiPathProbe} = require('probing');

const {describeRoute} = require('./../display');
const {describeRoutingFailure} = require('./../display');
const {getIcons} = require('./../display');
const {getIgnores} = require('./../routing');
const {getTags} = require('./../tags');
const getOutPeers = require('./get_out_peers');
const {offerInvoiceTries} = require('./constants');
const probeDestination = require('./probe_destination');

const defaultFinalCltvDelta = 144;
const defaultMaxPaths = 5;
const effectiveFeeRate = (n, m) => Number(BigInt(1e6) * BigInt(n) / BigInt(m));
const flatten = arr => [].concat(...arr);
const {isArray} = Array;
const isOffer = n => !!n && /^lno1/i.test(n);
const isPositive = n => isSafeInteger(n) && n > 0;
const {isSafeInteger} = Number;
const pathTimeoutMs = 1000 * 60 * 90;
const singlePath = 1;
const tokensAsMtokens = tokens => (BigInt(tokens) * BigInt(1e3)).toString();
const uniq = arr => Array.from(new Set(arr));
const unsupported = 501;
const withTotalFee = ({fee, ...res}) => ({total_fee: fee, ...res});

/** Probe a destination, looking for multiple non-overlapping paths

  An offer is probed with an invoice that is requested from the offer

  {
    avoid: [<Avoid Forwarding Through String>]
    [destination]: <Destination Public Key Hex String>
    [find_max]: <Find Maximum Payable On Probed Routes Below Tokens Number>
    [fs]: {
      getFile: <Read File Contents Function> (path, cbk) => {}
    }
    [in_through]: <Pay In Through Public Key Hex String>
    [is_ignoring_expiry]: <Probe Even When the Request Is Expired Bool>
    [is_strict_max_fee]: <Avoid Probing Too-High Fee Routes Bool>
    lnd: <Authenticated LND API Object>
    logger: <Winston Logger Object>
    max_fee: <Max Fee Tokens Number>
    [max_paths]: <Maximum Probe Paths Number>
    out: [<Out Through Peer With Public Key, Alias, or Tag String>]
    [out_filters]: [<Out Through Peer Filter Formula String>]
    [request]: <BOLT 11 Encoded Payment Request or BOLT 12 Offer String>
    [timeout_minutes]: <Stop Searching For Routes After N Minutes Number>
    [tokens]: <Tokens Amount String>
  }

  @returns via cbk or Promise
  {
    [blinded_path_fee]: <Blinded Path Fee Tokens Number>
    [fee]: <Total Fee Tokens To Destination Number>
    [latency_ms]: <Latency Milliseconds Number>
    [relays]: [[<Relaying Public Key Hex String>]]
    [routes_maximum]: <Maximum Sendable Tokens on Paths Number>
    [total_fee]: <Total Fee Tokens Including Blinded Path Fee Number>
  }
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!isArray(args.avoid)) {
          return cbk([400, 'ExpectedAvoidArrayToProbe']);
        }

        if (!args.lnd) {
          return cbk([400, 'ExpectedLndApiObjectToProbe']);
        }

        if (!args.logger) {
          return cbk([400, 'ExpectedLoggerObjectToStartProbe']);
        }

        if (args.max_fee === undefined) {
          return cbk([400, 'ExpectedMaxFeeToleranceToProbeDestination']);
        }

        if (!isArray(args.out)) {
          return cbk([400, 'ExpectedArrayOfOutPeersToStartProbe']);
        }

        const isMultiPath = !!args.find_max || args.max_paths !== singlePath;

        // An offer is paid over blinded paths, which are probed on one path
        if (isOffer(args.request) && isMultiPath) {
          return cbk([501, 'MultiPathProbeNotSupportedWithBlindedPaths']);
        }

        if (!!args.request && !isOffer(args.request)) {
          try {
            parsePaymentRequest({request: args.request});
          } catch (err) {
            return cbk([400, 'ExpectedValidPaymentRequestToProbe', {err}]);
          }
        }

        return cbk();
      },

      // Decode payment request
      decodeRequest: ['validate', ({}, cbk) => {
        // Exit early when there is no payment request to decode
        if (!args.request || isOffer(args.request)) {
          return cbk(null, {});
        }

        const decoded = parsePaymentRequest({request: args.request});

        return cbk(null, {
          cltv_delta: decoded.cltv_delta,
          destination: decoded.destination,
          features: decoded.features,
          paths: decoded.paths,
          routes: decoded.routes,
        });
      }],

      // Get channels for figuring out avoid flags
      getChannels: ['validate', ({}, cbk) => {
        // Exit early when there are no avoids
        if (!args.avoid.length) {
          return cbk();
        }

        return getChannels({lnd: args.lnd}, cbk);
      }],

      // Get node icons
      getIcons: ['validate', ({}, cbk) => {
        if (!args.fs || !args.find_max) {
          return cbk();
        }

        return getIcons({fs: args.fs}, cbk);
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

      // Determine if this wallet is a legacy
      isLegacy: ['validate', ({}, cbk) => {
        return getWalletVersion({lnd: args.lnd}, err => {
          if (!!err && err.slice().shift === unsupported) {
            return cbk(null, true);
          }

          if (!!err) {
            return cbk(err);
          }

          return cbk(null, false);
        });
      }],

      // Parse amount to probe
      tokens: ['validate', ({}, cbk) => {
        // Exit early when no tokens are specified
        if (!args.tokens) {
          return cbk();
        }

        try {
          parseAmount({amount: args.tokens});
        } catch (err) {
          return cbk([400, err.message]);
        }

        const {tokens} = parseAmount({amount: args.tokens});

        // The amount for an offer is in its invoice, so it is a whole amount
        if (isOffer(args.request) && !isPositive(tokens)) {
          return cbk([400, 'ExpectedPositiveAmountToProbeOffer']);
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
        if (!args.find_max && args.max_paths === singlePath) {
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

      // Get an invoice to probe for an offer
      getOfferInvoice: [
        'getBaseIgnores',
        'getOuts',
        'tokens',
        ({tokens}, cbk) =>
      {
        // Exit early when not probing an offer
        if (!isOffer(args.request)) {
          return cbk();
        }

        args.logger.info({requesting_invoice_for_offer: true});

        return getOfferInvoice({
          lnd: args.lnd,
          mtokens: !tokens ? undefined : tokensAsMtokens(tokens),
          offer: args.request,
          // An offer that does not answer in time is asked again
          resending: n => args.logger.info({asking_offer_again: n}),
          tries: offerInvoiceTries,
        },
        cbk);
      }],

      // Probe just through a single path
      singleProbe: [
        'getBaseIgnores',
        'getOfferInvoice',
        'getOuts',
        'tokens',
        ({getBaseIgnores, getOfferInvoice, getOuts, tokens}, cbk) =>
      {
        // Exit early when not finding max
        if (!!args.find_max || args.max_paths !== singlePath) {
          return cbk();
        }

        // An offer is probed with its invoice, which is for the amount
        const isInvoice = !!getOfferInvoice;

        return probeDestination({
          destination: args.destination,
          fs: args.fs,
          ignore: getBaseIgnores.ignore,
          in_through: args.in_through,
          invoice: getOfferInvoice,
          is_ignoring_expiry: args.is_ignoring_expiry,
          is_strict_max_fee: args.is_strict_max_fee,
          lnd: args.lnd,
          logger: args.logger,
          max_fee: args.max_fee,
          out_through: getOuts.public_keys,
          request: isInvoice ? undefined : args.request,
          tokens: isInvoice ? undefined : tokens,
        },
        cbk);
      }],

      // Get probe destination name
      getDestination: ['decodeRequest', ({decodeRequest}, cbk) => {
        const publicKey = decodeRequest.destination || args.destination;

        // Exit early when there is no destination, like for an offer
        if (!publicKey) {
          return cbk();
        }

        return getNode({
          is_omitting_channels: true,
          lnd: args.lnd,
          public_key: publicKey,
        },
        (err, res) => {
          if (!!err) {
            return cbk(null, publicKey);
          }

          return cbk(null, `${res.alias} ${publicKey}`.trim());
        });
      }],

      // Probe iteratively through multiple paths
      multiProbe: [
        'decodeRequest',
        'getDestination',
        'getIcons',
        'getIgnores',
        'getOuts',
        'isLegacy',
        ({
          decodeRequest,
          getDestination,
          getIcons,
          getIgnores,
          isLegacy,
        },
        cbk) =>
      {
        // Exit early when not doing a multi-path
        if (!args.find_max && args.max_paths === singlePath) {
          return cbk();
        }

        if (!!args.is_strict_max_fee) {
          return cbk([501, 'StrictMaxFeeNotSupportedWithMultiPathProbes']);
        }

        // Multi-path probing looks for paths to a destination, not to paths
        if (!!decodeRequest.paths) {
          return cbk([501, 'MultiPathProbeNotSupportedWithBlindedPaths']);
        }

        // Exit with error when the backing LND is below 0.10.0
        if (!!isLegacy) {
          return cbk([501, 'BackingLndDoesNotSupportMultiPathPayments']);
        }

        const paths = [];

        args.logger.info({probing: getDestination});

        const sub = subscribeToMultiPathProbe({
          cltv_delta: decodeRequest.cltv_delta || defaultFinalCltvDelta,
          destination: decodeRequest.destination || args.destination,
          features: decodeRequest.features,
          ignore: getIgnores.ignore,
          incoming_peer: args.in_through,
          lnd: args.lnd,
          max_fee: args.max_fee,
          max_paths: args.max_paths,
          path_timeout_ms: pathTimeoutMs,
          routes: decodeRequest.routes,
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

          // Exit early when there is only one path
          if (args.max_paths === singlePath) {
            return;
          }

          return args.logger.info({
            found_liquidity: formatTokens({tokens: liquidity}).display,
            found_paths: paths.length,
          });
        });

        sub.on('probing', async ({route}) => {
          const {description} = await describeRoute({
            route,
            lnd: args.lnd,
            tagged: !!getIcons ? getIcons.nodes : undefined,
          });

          return args.logger.info({probing: description});
        });

        sub.on('routing_failure', async failure => {
          const {description} = await describeRoutingFailure({
            index: failure.index,
            lnd: args.lnd,
            reason: failure.reason,
            route: failure.route,
            tagged: !!getIcons ? getIcons.nodes : undefined,
          });

          return args.logger.info({failure: description});
        });

        sub.on('success', ({paths}) => {
          const liquidity = paths.reduce((m, n) => m + n.liquidity, Number());
          const fees = paths.reduce((m, n) => m + n.fee, Number());
          const numPaths = paths.filter(n => !!n).length;
          const target = !args.find_max ? decodeRequest.tokens : undefined;

          args.logger.info({
            target_amount: !!target ? formatTokens({tokens: target}) : target,
            total_liquidity: formatTokens({tokens: liquidity}).display,
            total_fee: formatTokens({tokens: fees}).display,
            total_fee_rate: String(effectiveFeeRate(fees, liquidity)),
            total_paths: args.max_paths !== singlePath ? numPaths : undefined,
          });

          return cbk();
        });

        return;
      }],

      // Results of probe
      probe: [
        'multiProbe',
        'singleProbe',
        ({multiProbe, singleProbe}, cbk) =>
      {
        return cbk(null, multiProbe || singleProbe);
      }],

      // Check the fee
      checkFee: ['probe', ({probe}, cbk) => {
        if (!probe || probe.fee === undefined) {
          return cbk();
        }

        if (probe.fee > args.max_fee) {
          return cbk([503, 'FailedToFindPathUnderMaxFee', {
            max_fee: args.max_fee,
            needed_fee: probe.fee,
          }]);
        }

        return cbk();
      }],

      // Final probe result
      result: ['checkFee', 'probe', ({probe}, cbk) => {
        // Exit early when the probe was not through a blinded path
        if (!probe || probe.blinded_path_fee === undefined) {
          return cbk(null, probe);
        }

        // The fee of a blinded path probe is a total that includes the path fee
        return cbk(null, withTotalFee(probe));
      }],
    },
    returnResult({reject, resolve, of: 'result'}, cbk));
  });
};
