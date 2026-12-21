import razorpay from '../config/razorpay'

export async function fetchPaymentRefunds(paymentId: string) {
  const refunds = []
  for (let skip = 0; ; skip += 100) {
    const page = await razorpay.payments.fetchMultipleRefund(paymentId, { count: 100, skip })
    refunds.push(...page.items)
    if (page.items.length < 100) return refunds
  }
}

export async function requestIdempotentRefund(paymentId: string, amount: number, receipt: string) {
  const keyId = process.env.razorpay_key_id
  const secret = process.env.razorpay_key_secret
  if (!keyId || !secret) throw new Error('Razorpay credentials unavailable.')
  const response = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}/refund`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${keyId}:${secret}`).toString('base64')}`,
      'Content-Type': 'application/json',
      'X-Refund-Idempotency': receipt,
    },
    body: JSON.stringify({ amount, speed: 'normal', receipt }),
    signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) throw new Error(`Refund request returned HTTP ${response.status}; will reconcile again.`)
  const refund = await response.json() as { id: string; payment_id: string; amount: number; status: string }
  if (!refund.id || refund.payment_id !== paymentId || Number(refund.amount) !== amount) {
    throw new Error('Unexpected gateway refund response; will reconcile again.')
  }
  return refund
}
