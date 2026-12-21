import mongoose, { Schema, Types, Document } from 'mongoose'

export interface ICancellationSeat {
  seatId: Types.ObjectId
  seatNumber: string
  passengerName: string
  refundAmountPaise: number
}

export interface ISeatCancellation extends Document {
  bookingId: Types.ObjectId
  paymentId: Types.ObjectId
  tripId: Types.ObjectId
  razorpayPaymentId: string
  seats: ICancellationSeat[]
  amountPaise: number
  status: 'pending' | 'completed' | 'failed'
  razorpayRefundId?: string
  lastError?: string
  attemptedAt?: Date
  createdAt: Date
}

const schema = new Schema<ISeatCancellation>({
  bookingId: { type: Schema.Types.ObjectId, ref: 'Booking', required: true },
  paymentId: { type: Schema.Types.ObjectId, ref: 'payment', required: true },
  tripId: { type: Schema.Types.ObjectId, ref: 'Trip', required: true },
  razorpayPaymentId: { type: String, required: true },
  seats: [{
    seatId: { type: Schema.Types.ObjectId, ref: 'TripSeat', required: true },
    seatNumber: { type: String, required: true },
    passengerName: { type: String, required: true },
    refundAmountPaise: { type: Number, required: true },
  }],
  amountPaise: { type: Number, required: true, min: 1 },
  status: { type: String, enum: ['pending', 'completed', 'failed'], default: 'pending' },
  razorpayRefundId: String,
  lastError: String,
  attemptedAt: Date,
}, { timestamps: true })

schema.index({ status: 1, attemptedAt: 1 })
schema.index({ bookingId: 1, createdAt: -1 })

export const SeatCancellation = mongoose.model<ISeatCancellation>('SeatCancellation', schema)
