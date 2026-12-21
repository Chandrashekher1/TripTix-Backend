import { IPayment, PaymentModel } from '../models/payment'
import { fetchPaymentRefunds, requestIdempotentRefund } from './refundGateway'

const SWEEP_INTERVAL_MS = 60 * 1000

// The amount and receipt are persisted/derived before issuing the request, so a
// lost response or an overlapping worker uses the same gateway idempotency key.
export async function reconcilePayment(payment: IPayment): Promise<void> {
  const paymentId = payment.razorpayPaymentId
  const capturedAmount = payment.capturedAmountPaise
  if (!paymentId || !capturedAmount) throw new Error('Missing captured payment details.')

  const receipt = `reconcile_${payment._id}`
  const filter = { _id: payment._id, status: 'refund_pending' as const }
  const refunds = await fetchPaymentRefunds(paymentId)
  const processedAmount = refunds.filter(refund => refund.status === 'processed')
    .reduce((sum, refund) => sum + Number(refund.amount ?? 0), 0)
  const previousRefund = refunds.find(refund => refund.receipt === receipt || refund.id === payment.reconciliationRefundId)

  if (processedAmount >= capturedAmount) {
    await PaymentModel.updateOne(filter, { $set: {
      status: 'refunded', refundedAmountPaise: capturedAmount,
      reconciliationRefundId: previousRefund?.id ?? refunds.find(refund => refund.status === 'processed')?.id,
      reconciliationError: null,
    } })
    return
  }
  if (previousRefund?.status === 'failed') {
    await PaymentModel.updateOne(filter, { $set: {
      status: 'refund_failed', reconciliationRefundId: previousRefund.id,
      refundedAmountPaise: processedAmount, reconciliationError: 'Gateway refund failed. Manual review required.',
    } })
    return
  }
  if (refunds.some(refund => refund.status === 'pending')) return

  const remaining = capturedAmount - processedAmount
  // A processed refund with our receipt and an outstanding balance means a
  // separate adjustment is required. Preserve the existing operation identity.
  if (previousRefund) {
    await PaymentModel.updateOne(filter, { $set: {
      status: 'refund_failed', reconciliationRefundId: previousRefund.id,
      refundedAmountPaise: processedAmount, reconciliationError: 'Refund balance requires manual review.',
    } })
    return
  }

  await PaymentModel.updateOne({ ...filter, reconciliationRefundAmountPaise: { $exists: false } },
    { $set: { reconciliationRefundAmountPaise: remaining } })
  const current = await PaymentModel.findOne(filter)
  if (!current) return
  if (current.reconciliationRefundAmountPaise !== remaining) {
    await PaymentModel.updateOne(filter, { $set: {
      status: 'refund_failed', refundedAmountPaise: processedAmount,
      reconciliationError: 'Outstanding balance changed during refund reconciliation. Manual review required.',
    } })
    return
  }

  const refund = await requestIdempotentRefund(paymentId, remaining, receipt)
  await PaymentModel.updateOne(filter, { $set: {
    reconciliationRefundId: refund.id,
    reconciliationError: null,
    ...(refund.status === 'failed' ? { status: 'refund_failed', reconciliationError: 'Gateway refund failed. Manual review required.' } : {}),
    ...(refund.status === 'processed' ? { status: 'refunded', refundedAmountPaise: capturedAmount } : {}),
  } })
}

export function startPaymentReconciliationWorker(intervalMs = SWEEP_INTERVAL_MS): () => void {
  let running = false
  const sweep = async () => {
    if (running) return
    running = true
    try {
      const payments = await PaymentModel.find({ status: 'refund_pending' })
        .sort({ reconciliationAttemptedAt: 1 }).limit(20)
      for (const payment of payments) {
        try {
          await PaymentModel.updateOne({ _id: payment._id, status: 'refund_pending' }, { $set: { reconciliationAttemptedAt: new Date() } })
          await reconcilePayment(payment)
        } catch (error) {
          const message = error instanceof Error ? error.message : 'Refund reconciliation failed.'
          await PaymentModel.updateOne({ _id: payment._id, status: 'refund_pending' }, { $set: { reconciliationError: message } })
          console.error('Payment reconciliation failed:', payment._id, message)
        }
      }
    } catch (error) {
      console.error('Payment reconciliation sweep failed:', error)
    } finally {
      running = false
    }
  }
  void sweep()
  const timer = setInterval(sweep, intervalMs)
  return () => clearInterval(timer)
}
