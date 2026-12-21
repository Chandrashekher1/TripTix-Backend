import mongoose, { Types, Document } from 'mongoose';
export interface ICancellationSeat {
    seatId: Types.ObjectId;
    seatNumber: string;
    passengerName: string;
    refundAmountPaise: number;
}
export interface ISeatCancellation extends Document {
    bookingId: Types.ObjectId;
    paymentId: Types.ObjectId;
    tripId: Types.ObjectId;
    razorpayPaymentId: string;
    seats: ICancellationSeat[];
    amountPaise: number;
    status: 'pending' | 'completed' | 'failed';
    razorpayRefundId?: string;
    lastError?: string;
    attemptedAt?: Date;
    createdAt: Date;
}
export declare const SeatCancellation: mongoose.Model<ISeatCancellation, {}, {}, {}, Document<unknown, {}, ISeatCancellation, {}, {}> & ISeatCancellation & Required<{
    _id: Types.ObjectId;
}> & {
    __v: number;
}, any>;
//# sourceMappingURL=seatCancellation.d.ts.map