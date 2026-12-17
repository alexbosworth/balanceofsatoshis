const noDepositLimit = Number.MAX_SAFE_INTEGER;

/** Get the details of a swap out to complete from its decoded restart code

  {
    [is_loop_service]: <Is Swap Service Swap Bool>
    max_deposit_fee: <Maximum Fee For Deposit Tokens Number>
    [min_confirmations]: <Minimum Confirmations Wait Number>
    recovery: <Swap Request Recovery Hex String>
    response: <Swap Response Hex String>
    [sweep_address]: <Swap Sweep Chain Address String>
  }

  @returns
  {
    is_external_funding: <Payments Are Made By Hand Bool>
    is_loop_service: <Is Swap Service Swap Bool>
    max_deposit: <Maximum Swap Deposit Tokens Number>
    max_fee_deposit: <Maximum Fee For Deposit Tokens Number>
    [min_confirmations]: <Minimum Confirmations Wait Number>
    recovery: <Swap Request Recovery Hex String>
    response: <Swap Response Hex String>
    [sweep_address]: <Swap Sweep Chain Address String>
  }
*/
module.exports = args => {
  return {
    // Payments still to make are shown to pay by hand, even when the swap
    // was started as one that makes its own payments
    is_external_funding: true,
    is_loop_service: !!args.is_loop_service,
    // The deposit limit is checked at every stage of a swap, so a limit
    // could stop the recovery of funds after the deposit is paid. Without
    // one, the missing deposit of a swap with a peer is paid at any amount
    max_deposit: noDepositLimit,
    max_fee_deposit: args.max_deposit_fee,
    min_confirmations: args.min_confirmations,
    recovery: args.recovery,
    response: args.response,
    sweep_address: args.sweep_address,
  };
};
