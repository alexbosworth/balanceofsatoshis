const {randomBytes} = require('crypto');

const asyncAuto = require('async/auto');
const asyncify = require('async/asyncify');
const asyncMap = require('async/map');
const asyncRetry = require('async/retry');
const {createInvoice} = require('ln-service');
const {getChannels} = require('ln-service');
const {getChannel} = require('ln-service');
const {getHeight} = require('ln-service');
const {getIdentity} = require('ln-service');
const {getNetwork} = require('ln-sync');
const {getNodeAlias} = require('ln-sync');
const {isPrivate} = require('tiny-secp256k1');
const {parsePaymentRequest} = require('ln-service');
const {paymentPathFromChannels} = require('bolt04');
const qrcode = require('qrcode-terminal');
const {returnResult} = require('asyncjs-util');

const getInvoiceAmount = require('./get_invoice_amount');
const receiveVirtualPayment = require('./receive_virtual_payment');
const selectBlindedPath = require('./select_blinded_path');
const signPaymentRequest = require('./sign_payment_request');

const blindedPathsFeatureBit = 262;
const bufferAsHex = buffer => buffer.toString('hex');
const defaultFiatRateProvider = 'coinbase';
const defaultInvoiceDescription = '';
const hoursFromNow = h => new Date(Date.now() + (h * 3600000)).toISOString();
const {isArray} = Array;
const {isInteger} = Number;
const isNumber = n => !isNaN(n);
const makePrivateKey = () => randomBytes(32);
const {max} = Math;
const maxPathHops = 5;
const minHopsCount = 4;
const multiPathFeatureBits = [16, 17];
const paddingHop = 1;
const parseRequest = request => parsePaymentRequest({request});
const paymentSecretFeatureBits = [14, 15];
const tokensAsBigUnit = tokens => (tokens / 1e8).toFixed(8);
const tokensAsMtokens = tokens => (BigInt(tokens) * BigInt(1e3)).toString();
const uniq = arr => Array.from(new Set(arr));

/** Create an invoice for a requested amount

  {
    amount: <Invoice Amount String>
    ask: <Inquirer Function>
    [description]: <Invoice Description String>
    [expires_in]: <Invoice Expires In Hours Number>
    [is_encrypting_hints]: <Use Blinded Paths as Encrypted Hop Hints Bool>
    [is_hinting]: <Include Private Channels Bool>
    [is_including_qr]: <Include QR Code Bool>
    [is_rejecting_option]: <Is Rejecting Amount Increases Bool>
    [is_selecting_hops]: <Is Selecting Hops Bool>
    [is_virtual]: <Is Using Virtual Channel for Invoice Bool>
    lnd: <Authenticated LND API Object>
    [rate_provider]: <Fiat Rate Provider String>
    request: <Request Function>
    [virtual_fee_rate]: <Virtual Channel or Receiver Fee Rate PPM Number>
  }

  `virtual_fee_rate` is charged on a virtual channel or, with selected
  encrypted hints, by the receiver on the blinded path.

  @returns via cbk or Promise
  {
    [is_settled]: <Invoice Was Paid Bool>
    [qr]: <QR Code String>
    [request]: <BOLT 11 Payment Request String>
    [tokens]: <Invoice Amount Number>
  }
 */
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!args.amount) {
          return cbk([400, 'ExpectedInvoiceAmountToCreateNewInvoice']);
        }

        if (isNumber(args.amount) && !isInteger(Number(args.amount))) {
          return cbk([400, 'ExpectedIntegerAmountToInvoice']);
        }

        if (!args.ask) {
          return cbk([400, 'ExpectedAskFunctionToCreateNewInvoice']);
        }

        if (args.expires_in !== undefined && !args.expires_in) {
          return cbk([400, 'ExpectedNonZeroExpirationTimeForNewInvoice']);
        }

        if (!!args.is_hinting && !!args.is_selecting_hops) {
          return cbk([400, 'CannotUseDefaultHintsAndAlsoSelectHints']);
        }

        if (!!args.is_encrypting_hints && !!args.is_hinting) {
          return cbk([400, 'CannotUseDefaultHintsAndAlsoEncryptedHints']);
        }

        if (!!args.is_encrypting_hints && !!args.is_virtual) {
          return cbk([400, 'EncryptedHintsUnsupportedWithVirtualChannels']);
        }

        if (!!args.is_rejecting_option && !args.is_virtual) {
          return cbk([501, 'RejectingAmountChangesOnlySupportedWhenVirtual']);
        }

        if (!!args.is_virtual && !!args.is_hinting) {
          return cbk([400, 'UsingHopHintsIsUnsupportedWithVirtualChannels']);
        }

        if (!!args.is_virtual && !!args.is_selecting_hops) {
          return cbk([400, 'ChoosingHopHintsUnsupportedWithVirtualChannels']);
        }

        // A receiver fee is charged on a virtual channel or a selected path
        const isPath = !!args.is_encrypting_hints && !!args.is_selecting_hops;

        if (!!args.virtual_fee_rate && !args.is_virtual && !isPath) {
          return cbk([400, 'ExpectedVirtualChannelOrSelectedPathForFeeRate']);
        }

        if (!args.lnd) {
          return cbk([400, 'ExpectedAuthenticatedLndToCreateNewInvoice']);
        }

        if (!args.logger) {
          return cbk([400, 'ExpectedWinstonLoggerObjectToCreateNewInvoice']);
        }

        if (!args.request) {
          return cbk([400, 'ExpectedRequestFunctionToCreateNewInvoice']);
        }

        return cbk();
      },

      // Calculate invoice expiry date
      expiresAt: ['validate', ({}, cbk) => {
        // Exit early if expiry is not defined
        if (!args.expires_in) {
          return cbk();
        }

        return cbk(null, hoursFromNow(args.expires_in));
      }],

      // Get channels to allow for selecting individual hop hints
      getChannels: ['validate', ({}, cbk) => {
        // Exit early when not selecting hop hints
        if (!args.is_selecting_hops) {
          return cbk();
        }

        // Hop hints are only needed for private channels, paths use any channel
        return getChannels({
          is_active: true,
          is_private: !args.is_encrypting_hints || undefined,
          lnd: args.lnd,
        },
        cbk);
      }],

      // Get node aliases for channels for selecting hop hints
      getAliases: ['getChannels', ({getChannels}, cbk) => {
        // Exit early when not selecting hop hints
        if (!args.is_selecting_hops || !!args.is_encrypting_hints) {
          return cbk();
        }

        const ids = uniq(getChannels.channels.map(n => n.partner_public_key));

        return asyncMap(ids, (id, cbk) => {
          return getNodeAlias({id, lnd: args.lnd}, cbk);
        },
        cbk);
      }],

      // Get network name
      getNetwork: ['validate', ({}, cbk) => getNetwork({lnd: args.lnd}, cbk)],

      // Get wallet info
      getId: ['validate', ({}, cbk) => getIdentity({lnd: args.lnd}, cbk)],

      // Get tokens to invoice from the amount
      parseAmount: ['getNetwork', ({getNetwork}, cbk) => {
        return getInvoiceAmount({
          amount: args.amount,
          network: getNetwork.network,
          provider: args.rate_provider || defaultFiatRateProvider,
          request: args.request,
        },
        cbk);
      }],

      // Blinded paths need an amount to set the maximum size of the payment
      checkAmount: ['parseAmount', ({parseAmount}, cbk) => {
        // Exit early when not using encrypted hints
        if (!args.is_encrypting_hints) {
          return cbk();
        }

        if (!parseAmount.tokens) {
          return cbk([400, 'ExpectedNonZeroInvoiceAmountForEncryptedHints']);
        }

        return cbk();
      }],

      // Select a blinded path to use as encrypted hints
      selectPath: [
        'checkAmount',
        'getChannels',
        'getId',
        'parseAmount',
        ({getChannels, getId, parseAmount}, cbk) =>
      {
        // Exit early when not selecting a blinded path
        if (!args.is_encrypting_hints || !args.is_selecting_hops) {
          return cbk();
        }

        // Make sure there are some active channels to start a path from
        if (!getChannels.channels.length) {
          return cbk([400, 'NoActiveChannelsToSelectAsEncryptedHints']);
        }

        // A BOLT 11 field limits the path length, a receiver fee takes a hop
        const maxHops = !args.virtual_fee_rate ? maxPathHops :
          maxPathHops - paddingHop;

        return selectBlindedPath({
          ask: args.ask,
          channels: getChannels.channels,
          lnd: args.lnd,
          max_hops: maxHops,
          mtokens: tokensAsMtokens(parseAmount.tokens),
          public_key: getId.public_key,
        },
        cbk);
      }],

      // Get the current height to set the blinded path expiration
      getHeight: ['selectPath', ({selectPath}, cbk) => {
        // Exit early when there is no blinded path to constrain
        if (!selectPath) {
          return cbk();
        }

        return getHeight({lnd: args.lnd}, cbk);
      }],

      // Select hop hint channels
      selectChannels: [
        'getAliases',
        'getChannels',
        'parseAmount',
        ({getAliases, getChannels}, cbk) =>
      {
        // Exit early if not selecting channels
        if (!args.is_selecting_hops || !!args.is_encrypting_hints) {
          return cbk();
        }

        // Make sure there are some channels to select
        if (!getChannels.channels.length) {
          return cbk([400, 'NoRelevantChannelsToSelectAsHints']);
        }

        return args.ask({
          choices: getChannels.channels.map(channel => {
            const node = getAliases.find(({id}) => {
              return id === channel.partner_public_key
            });

            const value = channel.id;
            const inbound = `in: ${tokensAsBigUnit(channel.remote_balance)}`;
            const outbound = `out: ${tokensAsBigUnit(channel.local_balance)}`;

            return {
              value,
              name: `${value} ${node.alias}: ${inbound} | ${outbound}.`,
            };
          }),
          loop: false,
          message: `Channels to include as hints in the invoice?`,
          name: 'id',
          type: 'checkbox',
          validate: input => !!input.length,
        },
        ({id}) => cbk(null, id));
      }],

      // Get the policies of selected channels
      getPolicies: ['selectChannels', ({selectChannels}, cbk) => {
        // Exit early when there are no hint channels selected
        if (!selectChannels) {
          return cbk(null, []);
        }

        return asyncMap(selectChannels, (channel, cbk) => {
          return getChannel({id: channel, lnd: args.lnd}, (err, res) => {
            // Exit early when the channel isn't found
            if (isArray(err) && err.slice().shift() === 404) {
              return cbk();
            }

            if (!!err) {
              return cbk(err);
            }

            // Exit early when the channel policies are not defined
            if (!!res.policies.find(n => n.cltv_delta === undefined)) {
              return cbk();
            }

            return cbk(null, res);
          });
        },
        cbk);
      }],

      // Create the invoice in the LND database
      addInvoice: [
        'checkAmount',
        'expiresAt',
        'getPolicies',
        'parseAmount',
        'selectPath',
        ({expiresAt, parseAmount}, cbk) => {
        // Exit with error when no amount is given
        if (!!args.is_virtual && !parseAmount.tokens) {
          return cbk([400, 'ExpectedNonZeroInvoiceForVirtualChannel']);
        }

        // LND selects blinded paths itself when a path is not chosen manually
        const isSelecting = !!args.is_selecting_hops;
        const isLndBlinding = !!args.is_encrypting_hints && !isSelecting;

        return createInvoice({
          description: args.description || defaultInvoiceDescription,
          expires_at: expiresAt,
          is_encrypting_routes: isLndBlinding || undefined,
          is_including_private_channels: args.is_hinting || undefined,
          lnd: args.lnd,
          tokens: parseAmount.tokens,
        },
        cbk);
      }],

      // Blind the selected path with the payment identifier as the path id
      blindedPath: [
        'addInvoice',
        'getHeight',
        'getId',
        'selectPath',
        asyncify(({addInvoice, getHeight, getId, selectPath}) =>
      {
        // Exit early when there is no selected path to blind
        if (!selectPath) {
          return;
        }

        // The real hops of the path are the channel forwarders and the node
        const hops = selectPath.channels.length + [getId.public_key].length;

        // A receiver fee is charged by a padding hop, so one must be present
        const minHops = !args.virtual_fee_rate ? hops : hops + paddingHop;

        try {
          // Short paths are padded with dummy hops to hide their true length
          const path = paymentPathFromChannels({
            channels: selectPath.channels,
            cltv_delta: parseRequest(addInvoice.request).cltv_delta,
            current_block_height: getHeight.current_block_height,
            destination: getId.public_key,
            hop_count: max(minHops, minHopsCount),
            id: addInvoice.payment,
            max_mtokens: addInvoice.mtokens,
            receiver_fee_rate: args.virtual_fee_rate || undefined,
          });

          return path;
        } catch (err) {
          throw [503, 'FailedToCreateBlindedPathForHints', {err}];
        }
      })],

      // Make the key the virtual node signs and fails forwards with
      virtualKey: ['validate', ({}, cbk) => {
        // Exit early when not using a virtual channel
        if (!args.is_virtual) {
          return cbk();
        }

        return asyncRetry({}, asyncify(() => {
          const privateKey = makePrivateKey();

          // Very rarely random bytes are not a valid private key
          if (!isPrivate(privateKey)) {
            throw [503, 'ExpectedValidPrivateKeyFromRandomBytes'];
          }

          return bufferAsHex(privateKey);
        }),
        cbk);
      }],

      // Intercept virtual invoice forwards
      interceptVirtualInvoice: [
        'addInvoice',
        'getNetwork',
        'virtualKey',
        ({addInvoice, getNetwork, virtualKey}, cbk) =>
      {
        // Exit early when not intercepting the virtual forward
        if (!args.is_virtual) {
          return cbk();
        }

        const invoice = parseRequest(addInvoice.request);

        return receiveVirtualPayment({
          amount: args.amount,
          cltv_delta: invoice.cltv_delta,
          expires_at: invoice.expires_at,
          fee_rate: args.virtual_fee_rate,
          id: addInvoice.id,
          is_rejecting_option: args.is_rejecting_option,
          lnd: args.lnd,
          logger: args.logger,
          network: getNetwork.network,
          payment: addInvoice.payment,
          private_key: virtualKey,
          provider: args.rate_provider || defaultFiatRateProvider,
          request: args.request,
          secret: addInvoice.secret,
          tokens: addInvoice.tokens,
        },
        cbk);
      }],

      // Create the final signed public payment request
      publicRequest: [
        'addInvoice',
        'blindedPath',
        'expiresAt',
        'getId',
        'getNetwork',
        'getPolicies',
        'parseAmount',
        'virtualKey',
        ({
          addInvoice,
          blindedPath,
          expiresAt,
          getId,
          getNetwork,
          getPolicies,
          parseAmount,
          virtualKey,
        },
        cbk) =>
      {
        // Exit early if not using custom hop hints
        if (!args.is_selecting_hops && !args.is_virtual) {
          return cbk(null, {
            request: addInvoice.request,
            tokens: addInvoice.tokens,
          });
        }

        const details = parseRequest(addInvoice.request);

        // A virtual node takes a payment in one part, so it does not say that
        // it takes multiple paths
        const kept = details.features.filter(n => {
          return !args.is_virtual || !multiPathFeatureBits.includes(n.bit);
        });

        // A blinded path carries the payment secret, so the feature is dropped
        const features = !blindedPath ? kept : kept
          .filter(n => !paymentSecretFeatureBits.includes(n.bit))
          .concat([{bit: blindedPathsFeatureBit}]);

        return signPaymentRequest({
          features,
          channels: getPolicies,
          cltv_delta: details.cltv_delta,
          description: args.description || defaultInvoiceDescription,
          destination: getId.public_key,
          expires_at: expiresAt || details.expires_at,
          id: addInvoice.id,
          is_virtual: args.is_virtual,
          lnd: args.lnd,
          network: getNetwork.bitcoinjs,
          paths: !blindedPath ? undefined : [blindedPath],
          payment: !blindedPath ? addInvoice.payment : undefined,
          tokens: parseAmount.tokens,
          virtual_fee_rate: args.virtual_fee_rate,
          virtual_private_key: virtualKey,
        },
        cbk);
      }],

      // Get a QR code for the request URL
      qr: ['publicRequest', ({publicRequest}, cbk) => {
        // Exit early when not including the QR code
        if (!args.is_including_qr) {
          return cbk();
        }

        const url = `LIGHTNING:${publicRequest.request.toUpperCase()}`;

        return qrcode.generate(url, {small: true}, code => cbk(null, code));
      }],

      // Log the virtual channel payment request
      logRequest: ['publicRequest', 'qr', ({publicRequest, qr}, cbk) => {
        // Exit early when not using a virtual channel
        if (!args.is_virtual) {
          return cbk(null, {
            request: publicRequest,
            qr,
          });
        }

        args.logger.info({
          request: publicRequest.request,
          tokens: parseRequest(publicRequest.request).tokens,
          virtual_fee_rate: args.virtual_fee_rate || undefined,
          qr,
        });

        return cbk(null, {is_settled: true});
      }],
    },
    returnResult({reject, resolve, of: 'logRequest'}, cbk));
  });
};
