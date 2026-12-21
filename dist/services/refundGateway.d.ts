export declare function fetchPaymentRefunds(paymentId: string): Promise<import("razorpay/dist/types/refunds").Refunds.RazorpayRefund[]>;
export declare function requestIdempotentRefund(paymentId: string, amount: number, receipt: string): Promise<{
    id: string;
    payment_id: string;
    amount: number;
    status: string;
}>;
//# sourceMappingURL=refundGateway.d.ts.map