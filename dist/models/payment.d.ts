import { Document, Model, Types } from 'mongoose';
import { IPassenger } from './booking';
export interface IRefundLog {
    razorpayRefundId: string;
    amountPaise: number;
    seatId: Types.ObjectId;
    createdAt: Date;
}
export interface IPayment extends Document {
    userId: Types.ObjectId;
    tripId: Types.ObjectId;
    seatIds: Types.ObjectId[];
    lockId?: string;
    bookingId?: Types.ObjectId;
    amountPaise: number;
    currency: 'INR';
    razorpayOrderId: string;
    razorpayPaymentId?: string;
    status: 'pending' | 'completed' | 'failed' | 'refund_pending' | 'refund_failed' | 'partially_refunded' | 'refunded';
    capturedAmountPaise?: number;
    reconciliationReason?: string;
    reconciliationRefundAmountPaise?: number;
    reconciliationRefundId?: string;
    reconciliationError?: string;
    reconciliationAttemptedAt?: Date;
    refundedAmountPaise: number;
    refunds: IRefundLog[];
    passengerDetails?: IPassenger[];
    createdAt: Date;
    updatedAt: Date;
}
export declare const PaymentModel: Model<IPayment>;
//# sourceMappingURL=payment.d.ts.map