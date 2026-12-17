const asyncAuto = require('async/auto');
const {returnResult} = require('asyncjs-util');
const {subscribeToForwardRequests} = require('ln-service');
const {subscribeToForwards} = require('ln-service');

const resolveVirtualForward = require('./resolve_virtual_forward');
const settleVirtualPayment = require('./settle_virtual_payment');
const {virtualCltvDelta} = require('./constants');

const defaultTimeoutCheckMs = 1000 * 60 * 3;
const mtokensAsBigUnit = n => (Number(n / BigInt(1000)) / 1e8).toFixed(8);
const sumOf = arr => arr.reduce((sum, n) => sum + BigInt(n), BigInt(0));
const unknownPayment = 'unknown_payment_hash';

/** Receive a payment to a virtual channel invoice

  {
    amount: <Invoice Amount String>
    cltv_delta: <Invoice Final CLTV Delta Number>
    expires_at: <Invoice Expires At ISO 8601 Date String>
    [fee_rate]: <Virtual Channel Fee Rate PPM Number>
    id: <Invoice Payment Hash Hex String>
    [is_rejecting_option]: <Is Rejecting Amount Increases Bool>
    lnd: <Authenticated LND API Object>
    logger: <Winston Logger Object>
    network: <Network Name String>
    payment: <Invoice Payment Nonce Hex String>
    private_key: <Virtual Node Private Key Hex String>
    provider: <Fiat Rate Provider String>
    request: <Request Function>
    secret: <Invoice Preimage Hex String>
    tokens: <Invoiced Tokens Number>
  }

  @returns via cbk or Promise
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!args.expires_at) {
          return cbk([400, 'ExpectedInvoiceExpiryToReceiveVirtualPayment']);
        }

        if (!args.lnd) {
          return cbk([400, 'ExpectedLndToReceiveVirtualPayment']);
        }

        if (!args.logger) {
          return cbk([400, 'ExpectedLoggerToReceiveVirtualPayment']);
        }

        return cbk();
      },

      // Intercept forwards until the payment arrives
      receive: ['validate', ({}, cbk) => {
        args.logger.info({listening_for_virtual_channel_payment: true});

        const expiry = new Date(args.expires_at);
        const htlcs = subscribeToForwards({lnd: args.lnd});
        const stop = new AbortController();
        const sub = subscribeToForwardRequests({lnd: args.lnd});

        const payment = {
          is_finished: false,
          is_settling: false,
          is_watching: false,
        };

        const finished = err => {
          // Exit early when already finished
          if (payment.is_finished) {
            return;
          }

          payment.is_finished = true;

          clearInterval(interval);

          // A payment that is being settled stops being waited on
          stop.abort();

          // Without listeners, the HTLC events stream is canceled
          htlcs.removeAllListeners();

          // Without listeners, new forwards are resumed for LND to route
          sub.removeAllListeners();

          // The stream to LND is closed so that it does not outlive this
          sub.cancel();

          return cbk(err);
        };

        // Stop listening for the payment when the invoice expires
        const interval = setInterval(() => {
          // Exit early when there is time left, or a payment is being taken
          if (new Date() < expiry || payment.is_settling) {
            return;
          }

          return finished([408, 'TimedOutWaitingForPayment']);
        },
        defaultTimeoutCheckMs);

        // HTLC events are restarted after an error, so it is only shown
        htlcs.on('error', err => args.logger.error({err}));

        // The outcome of a payment is only known from events that are sent
        htlcs.on('restarting', () => payment.is_watching = false);
        htlcs.on('subscribed', () => payment.is_watching = true);

        // Listen for an error on the requests subscription. LND ends the
        // stream with an error when it does not accept a resolution
        sub.on('error', err => {
          args.logger.error({err});

          return finished(err);
        });

        // Listen for forwards: probes and payments
        sub.on('forward_request', forward => {
          return resolveVirtualForward({
            accept: forward.accept,
            cltv_delta: args.cltv_delta,
            fee_mtokens: forward.fee_mtokens,
            fee_rate: args.fee_rate,
            forward_cltv_delta: forward.cltv_delta,
            hash: forward.hash,
            id: args.id,
            lnd: args.lnd,
            logger: args.logger,
            mtokens: forward.mtokens,
            onion: forward.onion,
            payment: args.payment,
            private_key: args.private_key,
            reject: forward.reject,
            timeout: forward.timeout - forward.cltv_delta,
            tokens: args.tokens,
            virtual_cltv_delta: virtualCltvDelta,
          },
          (err, res) => {
            if (!!err) {
              args.logger.error({err});

              return finished(err);
            }

            // Exit early when the forward is not the payment
            if (!res.is_held) {
              return;
            }

            // The forward passed checks 1 to 10 of the payment
            // Check 11: a payment is late once the invoice is paid, is being
            // paid, or expired
            const isLate = payment.is_finished || payment.is_settling;

            // Exit early when the payment is late
            if (isLate || new Date() >= expiry) {
              // A failure to fail a late payment does not stop the payment
              return forward.reject({
                failure_authentication: [res.shared_secret],
                failure_reason: unknownPayment,
              })
              .then(() => {}, err => {
                return payment.is_finished ? null : args.logger.error({err});
              });
            }

            // Payments that arrive from here on are failed as late
            payment.is_settling = true;

            return settleVirtualPayment({
              htlcs,
              amount: args.amount,
              expires_at: args.expires_at,
              is_rejecting_option: args.is_rejecting_option,
              is_watching: payment.is_watching,
              lnd: args.lnd,
              logger: args.logger,
              network: args.network,
              payment: {
                in_channel: forward.in_channel,
                in_payment: forward.in_payment,
                reject: forward.reject,
                settle: forward.settle,
                shared_secret: res.shared_secret,
              },
              provider: args.provider,
              request: args.request,
              secret: args.secret,
              signal: stop.signal,
              tokens: args.tokens,
            },
            (err, res) => {
              // Exit early when already finished
              if (payment.is_finished) {
                return;
              }

              // Exit early when the payment could not be settled
              if (!!err) {
                args.logger.error({err});

                return finished(err);
              }

              payment.is_settling = false;

              // Exit early when the payment was failed, another can be made
              if (!res.is_settled) {
                return;
              }

              // What the payment pays is what would be sent on to the virtual
              // node, and the fee of the virtual channel
              const got = sumOf([forward.fee_mtokens, forward.mtokens]);

              args.logger.info({received: mtokensAsBigUnit(got)});

              return finished();
            });
          });
        });

        return;
      }],
    },
    returnResult({reject, resolve}, cbk));
  });
};
