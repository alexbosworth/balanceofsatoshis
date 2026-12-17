const asyncAuto = require('async/auto');
const asyncReflect = require('async/reflect');
const asyncRetry = require('async/retry');
const {returnResult} = require('asyncjs-util');

const getInvoiceAmount = require('./get_invoice_amount');
const getPendingHtlcKeys = require('./get_pending_htlc_keys');

const expired = 'ExpectedUnexpiredInvoiceToSettleVirtualPayment';
const {isArray} = Array;
const isPast = date => !!date && Date.now() >= Date.parse(date);
const nodeFailure = 'temporary_node_failure';
const outcomeWaitMs = 1000 * 5;
const paymentKey = n => `${n.in_channel}/${n.in_payment}`;
const resolvedInterval = 1000;
const resolvedTimes = 120;
const retryableError = 'UnexpectedErrorWritingForwardResolution';
const settleInterval = 1000;
const settleTimes = 3;
const stillHeld = 'ExpectedSettledPaymentToBeResolved';
const unknownPayment = 'unknown_payment_hash';

/** Settle the held payment to a virtual channel invoice

  {
    amount: <Invoice Amount String>
    [expires_at]: <Invoice Expires At ISO 8601 Date String>
    htlcs: <HTLC Events Subscription EventEmitter Object>
    [is_rejecting_option]: <Is Rejecting Amount Increases Bool>
    [is_watching]: <HTLC Events Are Being Sent Bool>
    lnd: <Authenticated LND API Object>
    logger: <Winston Logger Object>
    network: <Network Name String>
    payment: {
      in_channel: <Inbound Standard Format Channel Id String>
      in_payment: <Inbound Channel Payment Id Number>
      reject: <Reject Forward Function>
      settle: <Settle Forward Function>
      shared_secret: <Virtual Node Onion Shared Secret Hex String>
    }
    provider: <Fiat Rate Provider String>
    request: <Request Function>
    secret: <Invoice Preimage Hex String>
    [signal]: <Stop Waiting For The Payment To Resolve AbortSignal Object>
    tokens: <Invoiced Tokens Number>
  }

  @returns via cbk or Promise
  {
    is_settled: <Invoice Was Paid Bool>
  }
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!args.htlcs) {
          return cbk([400, 'ExpectedHtlcEventsToSettleVirtualPayment']);
        }

        if (!args.lnd) {
          return cbk([400, 'ExpectedLndToSettleVirtualPayment']);
        }

        if (!args.logger) {
          return cbk([400, 'ExpectedLoggerToSettleVirtualPayment']);
        }

        if (!args.payment) {
          return cbk([400, 'ExpectedHeldPaymentToSettleVirtualPayment']);
        }

        if (!args.secret) {
          return cbk([400, 'ExpectedInvoiceSecretToSettleVirtualPayment']);
        }

        if (args.tokens === undefined) {
          return cbk([400, 'ExpectedInvoicedTokensToSettleVirtualPayment']);
        }

        return cbk();
      },

      // Watch for the final outcome of the payment from the start, so that
      // the outcome cannot be missed before or after the preimage is sent
      watch: ['validate', ({}, cbk) => {
        const key = paymentKey(args.payment);

        const watch = {is_missed: false, is_subscribed: !!args.is_watching};

        // Events are missed from when they stop until they are sent again
        watch.restarting = () => {
          watch.is_missed = true;
          watch.is_subscribed = false;

          // The outcome is not waited on once it can be missed
          return !!watch.resolved ? watch.resolved() : undefined;
        };

        watch.resolution = resolution => {
          // Exit early when this is the outcome of another forward
          if (paymentKey(resolution) !== key) {
            return;
          }

          watch.outcome = {is_settled: !!resolution.is_settled};

          return !!watch.resolved ? watch.resolved() : undefined;
        };

        watch.subscribed = () => watch.is_subscribed = true;

        // The outcome of the payment stops being watched
        watch.stop = () => {
          args.htlcs.removeListener('resolved', watch.resolution);
          args.htlcs.removeListener('restarting', watch.restarting);
          args.htlcs.removeListener('subscribed', watch.subscribed);

          return;
        };

        args.htlcs.on('resolved', watch.resolution);
        args.htlcs.on('restarting', watch.restarting);
        args.htlcs.on('subscribed', watch.subscribed);

        return cbk(null, watch);
      }],

      // Get the current amount to check for optionality
      getAmount: ['watch', asyncReflect(({}, cbk) => {
        // Exit early when not checking for optionality
        if (!args.is_rejecting_option) {
          return cbk();
        }

        return getInvoiceAmount({
          amount: args.amount,
          network: args.network,
          provider: args.provider,
          request: args.request,
        },
        cbk);
      })],

      // Reason to fail the payment as the virtual node
      failure: ['getAmount', ({getAmount}, cbk) => {
        // Exit early when the current amount is not known
        if (!!getAmount.error) {
          args.logger.error({failed_to_get_invoice_amount: getAmount.error});

          return cbk(null, nodeFailure);
        }

        // Exit early and reject when the received tokens is too low
        if (!!getAmount.value && getAmount.value.tokens > args.tokens) {
          args.logger.error({
            rejected: true,
            invoice_acceptable_amount_increased: getAmount.value.tokens,
          });

          return cbk(null, unknownPayment);
        }

        // Exit early when the invoice expired while the amount was checked:
        // the payment is failed like a payment that arrives after the expiry
        if (isPast(args.expires_at)) {
          return cbk(null, unknownPayment);
        }

        return cbk();
      }],

      // Fail the payment, the payer sees the virtual node failing it
      reject: ['failure', ({failure}, cbk) => {
        // Exit early when there is no failure
        if (!failure) {
          return cbk();
        }

        // A payment that could not be failed does not stop another payment
        return args.payment.reject({
          failure_authentication: [args.payment.shared_secret],
          failure_reason: failure,
        })
        .then(() => cbk(), err => {
          args.logger.error({failed_to_fail_payment: err});

          return cbk();
        });
      }],

      // Take the payment
      settle: ['failure', 'watch', asyncReflect(({failure, watch}, cbk) => {
        // Exit early when the payment is failed
        if (!!failure) {
          return cbk();
        }

        args.logger.info({
          receiving_channel: args.payment.in_channel,
          accepting_payment: true,
        });

        // Only a failed write to an open stream is tried again, a closed
        // stream or a forward that is already resolved cannot be settled.
        // A retry relies on ln-service keeping a forward held when its write
        // fails, and on the failed write not having reached LND
        const errorFilter = err => {
          const [, message] = isArray(err) ? err : [];

          return message === retryableError;
        };

        const retry = {
          errorFilter,
          interval: settleInterval,
          times: settleTimes,
        };

        return asyncRetry(retry, cbk => {
          // Exit early when the invoice expired, like before a retry
          if (isPast(args.expires_at)) {
            return cbk([400, expired]);
          }

          // The outcome can be known when events are sent from here on
          watch.is_missed = !watch.is_subscribed;

          return args.payment.settle({secret: args.secret})
            .then(() => cbk(), cbk);
        },
        cbk);
      })],

      // Fail back a payment that could not be settled so that it is not held
      release: ['failure', 'settle', asyncReflect(({failure, settle}, cbk) => {
        // Exit early when the payment is failed, or was settled
        if (!!failure || !settle.error) {
          return cbk();
        }

        const [, message] = isArray(settle.error) ? settle.error : [];

        // A payment that was not settled before the expiry is failed like a
        // payment that arrives after the expiry
        return args.payment.reject({
          failure_authentication: [args.payment.shared_secret],
          failure_reason: message === expired ? unknownPayment : nodeFailure,
        })
        .then(() => cbk(), cbk);
      })],

      // Wait for LND to stop holding the payment that it was sent the
      // preimage for, so that it is resolved before it is shown as received
      resolved: [
        'failure',
        'settle',
        'watch',
        asyncReflect(({failure, settle, watch}, cbk) =>
      {
        // Exit early when the payment is failed, or was not settled
        if (!!failure || !!settle.error) {
          return cbk();
        }

        const key = paymentKey(args.payment);

        // Only a payment that is still held is looked up again
        const errorFilter = err => {
          const [, message] = isArray(err) ? err : [];

          return message === stillHeld;
        };

        const retry = {
          errorFilter,
          interval: resolvedInterval,
          times: resolvedTimes,
        };

        return asyncRetry(retry, cbk => {
          // Exit early when LND already reported the outcome of the payment
          if (!!watch.outcome) {
            return cbk();
          }

          // Exit early when waiting was stopped
          if (!!args.signal && args.signal.aborted) {
            return cbk([503, 'StoppedWaitingForVirtualPaymentToResolve']);
          }

          return getPendingHtlcKeys({lnd: args.lnd}, (err, res) => {
            if (!!err) {
              return cbk(err);
            }

            // Exit early when the payment is still held
            if (res.keys.includes(key)) {
              return cbk([503, stillHeld]);
            }

            return cbk();
          });
        },
        cbk);
      })],

      // Wait for LND to report the outcome of the payment that it stopped
      // holding: leaving the pending payments does not say it was settled
      outcome: [
        'failure',
        'resolved',
        'settle',
        'watch',
        ({failure, settle, watch}, cbk) =>
      {
        // Exit early when LND was not sent the preimage
        if (!!failure || !!settle.error) {
          return cbk();
        }

        // Exit early when the outcome is known, or cannot be known
        if (!!watch.outcome || watch.is_missed) {
          return cbk();
        }

        // Exit early when waiting was stopped
        if (!!args.signal && args.signal.aborted) {
          return cbk();
        }

        // The outcome is waited on for a while after the payment resolved, or
        // after looking up whether it resolved failed
        const timer = setTimeout(() => watch.resolved(), outcomeWaitMs);

        watch.resolved = () => {
          clearTimeout(timer);

          watch.resolved = undefined;

          return cbk();
        };

        return;
      }],

      // The payment is settled when LND reports it as settled
      settled: [
        'failure',
        'outcome',
        'reject',
        'release',
        'resolved',
        'settle',
        'watch',
        ({failure, release, resolved, settle, watch}, cbk) =>
      {
        watch.stop();

        // Exit early when the payment is failed
        if (!!failure) {
          return cbk(null, {is_settled: false});
        }

        // Exit early when LND reported the outcome of the payment, which says
        // more than looking up whether the payment is still pending
        if (!settle.error && !!watch.outcome) {
          return cbk(null, {is_settled: watch.outcome.is_settled});
        }

        // Exit early when LND was sent the preimage, but the payment was not
        // seen to be resolved
        if (!settle.error && !!resolved.error) {
          return cbk([
            503,
            'FailedToConfirmVirtualPaymentWasResolved',
            {err: resolved.error, is_preimage_sent: true},
          ]);
        }

        // Exit early when LND was sent the preimage, but the outcome was not
        // seen: events were missed, or did not report it in time
        if (!settle.error) {
          return cbk([
            503,
            'FailedToConfirmVirtualPaymentWasResolved',
            {
              err: [503, 'ExpectedOutcomeOfSettledVirtualPayment'],
              is_preimage_sent: true,
            },
          ]);
        }

        // LND was not sent the preimage. A payment that could not be failed
        // back either may still be held
        return cbk([
          503,
          'FailedToSettleVirtualPayment',
          {err: settle.error, is_failed_back: !release.error},
        ]);
      }],
    },
    returnResult({reject, resolve, of: 'settled'}, cbk));
  });
};
