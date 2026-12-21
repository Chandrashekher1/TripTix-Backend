"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.fetchPaymentRefunds = fetchPaymentRefunds;
exports.requestIdempotentRefund = requestIdempotentRefund;
const razorpay_1 = __importDefault(require("../config/razorpay"));
async function fetchPaymentRefunds(paymentId) {
    const refunds = [];
    for (let skip = 0;; skip += 100) {
        const page = await razorpay_1.default.payments.fetchMultipleRefund(paymentId, { count: 100, skip });
        refunds.push(...page.items);
        if (page.items.length < 100)
            return refunds;
    }
}
async function requestIdempotentRefund(paymentId, amount, receipt) {
    const keyId = process.env.razorpay_key_id;
    const secret = process.env.razorpay_key_secret;
    if (!keyId || !secret)
        throw new Error('Razorpay credentials unavailable.');
    const response = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}/refund`, {
        method: 'POST',
        headers: {
            Authorization: `Basic ${Buffer.from(`${keyId}:${secret}`).toString('base64')}`,
            'Content-Type': 'application/json',
            'X-Refund-Idempotency': receipt,
        },
        body: JSON.stringify({ amount, speed: 'normal', receipt }),
        signal: AbortSignal.timeout(15000),
    });
    if (!response.ok)
        throw new Error(`Refund request returned HTTP ${response.status}; will reconcile again.`);
    const refund = await response.json();
    if (!refund.id || refund.payment_id !== paymentId || Number(refund.amount) !== amount) {
        throw new Error('Unexpected gateway refund response; will reconcile again.');
    }
    return refund;
}
//# sourceMappingURL=refundGateway.js.map