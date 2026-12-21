"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.CancellationError = void 0;
exports.requestSeatCancellation = requestSeatCancellation;
exports.processSeatCancellation = processSeatCancellation;
exports.startSeatCancellationWorker = startSeatCancellationWorker;
const mongoose_1 = __importStar(require("mongoose"));
const booking_1 = require("../models/booking");
const payment_1 = require("../models/payment");
const trip_1 = require("../models/trip");
const tripSeat_1 = require("../models/tripSeat");
const seatCancellation_1 = require("../models/seatCancellation");
const refundGateway_1 = require("./refundGateway");
const socket_1 = require("../routes/socket");
class CancellationError extends Error {
    constructor(statusCode, message) {
        super(message);
        this.statusCode = statusCode;
    }
}
exports.CancellationError = CancellationError;
async function requestSeatCancellation(bookingId, seatIds, userId, isAdmin) {
    const session = await mongoose_1.default.startSession();
    try {
        return await session.withTransaction(async () => {
            const booking = await booking_1.Booking.findById(bookingId).session(session);
            if (!booking)
                throw new CancellationError(404, 'Booking not found.');
            if (String(booking.userId) !== userId && !isAdmin)
                throw new CancellationError(403, 'Access denied.');
            const ids = seatIds.map(id => new mongoose_1.Types.ObjectId(id));
            const sameSeats = { 'seats.seatId': { $all: ids }, seats: { $size: ids.length } };
            const previous = await seatCancellation_1.SeatCancellation.findOne({ bookingId: booking._id, ...sameSeats, status: { $in: ['pending', 'completed'] } }).session(session);
            if (previous)
                return previous;
            if (booking.pendingCancellationId)
                throw new CancellationError(409, 'Another cancellation is being processed for this booking.');
            if (booking.status === 'cancelled')
                throw new CancellationError(400, 'Booking already cancelled.');
            const trip = await trip_1.Trip.findById(booking.tripId).session(session);
            if (!trip)
                throw new CancellationError(404, 'Associated trip not found.');
            if (trip.departureDate <= new Date())
                throw new CancellationError(400, 'Cannot cancel after trip departure.');
            const original = booking.seatIds.map(String);
            const cancelled = new Set(booking.cancelledSeats.map(seat => String(seat.seatId)));
            const active = original.filter(id => !cancelled.has(id));
            if (seatIds.some(id => !active.includes(id)))
                throw new CancellationError(400, 'One or more requested seats are not active in this booking.');
            const payment = await payment_1.PaymentModel.findOne({ $or: [
                    { bookingId: booking._id },
                    ...(booking.razorpayOrderId ? [{ razorpayOrderId: booking.razorpayOrderId }] : []),
                ] }).session(session);
            if (!payment?.razorpayPaymentId || !['completed', 'partially_refunded'].includes(payment.status) ||
                (payment.bookingId && String(payment.bookingId) !== bookingId) || String(payment.userId) !== String(booking.userId) ||
                String(payment.tripId) !== String(booking.tripId)) {
                throw new CancellationError(409, 'No eligible payment found for this booking.');
            }
            // Serialize refund requests for this booking before contacting the gateway.
            const cancellationId = new mongoose_1.Types.ObjectId();
            booking.pendingCancellationId = cancellationId;
            await booking.save({ session });
            const inventory = await tripSeat_1.TripSeat.find({ _id: { $in: ids }, tripId: booking.tripId, status: 'booked' })
                .populate('seatId', 'seatNumber').session(session);
            if (inventory.length !== ids.length)
                throw new CancellationError(409, 'A selected seat is no longer booked.');
            for (const seat of inventory) {
                if (seat.bookingId && String(seat.bookingId) !== bookingId)
                    throw new CancellationError(409, 'Seat belongs to another booking.');
                if (!seat.bookingId) {
                    // Legacy bookings did not record the owner on TripSeat. Only claim an unambiguous active seat.
                    const conflicting = await booking_1.Booking.findOne({ _id: { $ne: booking._id }, tripId: booking.tripId,
                        status: { $in: ['confirmed', 'partially_cancelled'] }, seatIds: seat._id,
                        'cancelledSeats.seatId': { $ne: seat._id },
                    }).session(session);
                    if (conflicting)
                        throw new CancellationError(409, 'Legacy seat ownership is ambiguous. Contact support.');
                    const claimed = await tripSeat_1.TripSeat.updateOne({ _id: seat._id, status: 'booked', bookingId: null }, { $set: { bookingId: booking._id } }, { session });
                    if (claimed.modifiedCount !== 1)
                        throw new CancellationError(409, 'Seat ownership changed. Try again.');
                }
            }
            const remaining = payment.amountPaise - (payment.refundedAmountPaise || 0);
            const base = Math.floor(remaining / active.length);
            const remainder = remaining % active.length;
            const byId = new Map(inventory.map(seat => [String(seat._id), seat]));
            const seats = active.filter(id => seatIds.includes(id)).map(id => {
                const seat = byId.get(id);
                const passenger = booking.passengerDetails.find(p => String(p.seatId) === id) || booking.passengerDetails[original.indexOf(id)];
                return { seatId: new mongoose_1.Types.ObjectId(id), seatNumber: seat.seatId?.seatNumber || id,
                    passengerName: passenger?.name || 'Passenger', refundAmountPaise: base + (active.indexOf(id) < remainder ? 1 : 0) };
            });
            const amountPaise = seats.reduce((sum, seat) => sum + seat.refundAmountPaise, 0);
            if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0 || amountPaise > remaining)
                throw new CancellationError(409, 'Invalid refund balance.');
            const [cancellation] = await seatCancellation_1.SeatCancellation.create([{ _id: cancellationId, bookingId: booking._id, paymentId: payment._id,
                    tripId: booking.tripId, razorpayPaymentId: payment.razorpayPaymentId, seats, amountPaise, status: 'pending' }], { session });
            return cancellation;
        });
    }
    finally {
        await session.endSession();
    }
}
async function finalizeCancellation(cancellationId, refundId, processed) {
    const session = await mongoose_1.default.startSession();
    try {
        const result = await session.withTransaction(async () => {
            const cancellation = await seatCancellation_1.SeatCancellation.findById(cancellationId).session(session);
            if (!cancellation || cancellation.status !== 'pending')
                return null;
            cancellation.status = processed ? 'completed' : 'failed';
            cancellation.razorpayRefundId = refundId;
            cancellation.lastError = processed ? undefined : 'Razorpay reported the refund failed. Seats remain booked.';
            await cancellation.save({ session });
            const booking = await booking_1.Booking.findOne({ _id: cancellation.bookingId, pendingCancellationId: cancellation._id }).session(session);
            if (!booking)
                throw new Error('Cancellation no longer owns the booking.');
            if (processed) {
                const payment = await payment_1.PaymentModel.findById(cancellation.paymentId).session(session);
                if (!payment || payment.razorpayPaymentId !== cancellation.razorpayPaymentId ||
                    (payment.refundedAmountPaise || 0) + cancellation.amountPaise > payment.amountPaise)
                    throw new Error('Refund balance requires review.');
                const released = await tripSeat_1.TripSeat.updateMany({ _id: { $in: cancellation.seats.map(seat => seat.seatId) },
                    tripId: cancellation.tripId, status: 'booked', bookingId: booking._id }, { $set: { status: 'available', bookingId: null, lockedBy: null, lockedUntil: null, lockId: null } }, { session });
                if (released.modifiedCount !== cancellation.seats.length)
                    throw new Error('Refund processed, but seat ownership changed. Manual review required.');
                for (const seat of cancellation.seats) {
                    booking.cancelledSeats.push({ seatId: seat.seatId, seatNumber: seat.seatNumber, passengerName: seat.passengerName,
                        refundAmountPaise: seat.refundAmountPaise, razorpayRefundId: refundId, cancelledAt: new Date() });
                    payment.refunds.push({ seatId: seat.seatId, amountPaise: seat.refundAmountPaise, razorpayRefundId: refundId, createdAt: new Date() });
                }
                booking.status = booking.cancelledSeats.length === booking.seatIds.length ? 'cancelled' : 'partially_cancelled';
                payment.refundedAmountPaise = (payment.refundedAmountPaise || 0) + cancellation.amountPaise;
                payment.status = payment.refundedAmountPaise === payment.amountPaise ? 'refunded' : 'partially_refunded';
                await payment.save({ session });
            }
            booking.pendingCancellationId = undefined;
            await booking.save({ session });
            return { cancellation, bookingStatus: booking.status };
        });
        if (processed && result && global.io) {
            const { cancellation } = result;
            global.io.to((0, socket_1.tripRoom)(String(cancellation.tripId))).emit('seatsUpdated', {
                tripId: String(cancellation.tripId), seatIds: cancellation.seats.map(seat => String(seat.seatId)), status: 'available',
            });
        }
    }
    finally {
        await session.endSession();
    }
}
async function processSeatCancellation(cancellation) {
    if (cancellation.status !== 'pending')
        return;
    await seatCancellation_1.SeatCancellation.updateOne({ _id: cancellation._id, status: 'pending' }, { $set: { attemptedAt: new Date() } });
    const receipt = `cancel_${cancellation._id}`;
    try {
        const refunds = await (0, refundGateway_1.fetchPaymentRefunds)(cancellation.razorpayPaymentId);
        const refund = refunds.find(item => item.receipt === receipt || (cancellation.razorpayRefundId && item.id === cancellation.razorpayRefundId));
        if (!refund) {
            const current = await seatCancellation_1.SeatCancellation.findOne({ _id: cancellation._id, status: 'pending' });
            if (!current)
                return;
            if (current.razorpayRefundId)
                throw new Error('Existing refund not visible at gateway yet.');
            if (refunds.some(item => item.status === 'pending'))
                return;
            const payment = await payment_1.PaymentModel.findById(current.paymentId);
            const gatewayRefunded = refunds.filter(item => item.status === 'processed')
                .reduce((sum, item) => sum + Number(item.amount ?? 0), 0);
            if (!payment || gatewayRefunded !== (payment.refundedAmountPaise || 0) ||
                gatewayRefunded + current.amountPaise > payment.amountPaise) {
                throw new Error('Gateway and local refund balances differ. Manual review required before issuing another refund.');
            }
            const requested = await (0, refundGateway_1.requestIdempotentRefund)(current.razorpayPaymentId, current.amountPaise, receipt);
            // Save the gateway identifier before local finalization, including when it is still pending.
            await seatCancellation_1.SeatCancellation.updateOne({ _id: current._id, status: 'pending' }, { $set: { razorpayRefundId: requested.id, lastError: null } });
            if (requested.status === 'processed' || requested.status === 'failed')
                await finalizeCancellation(current._id, requested.id, requested.status === 'processed');
            return;
        }
        if (refund.payment_id !== cancellation.razorpayPaymentId || Number(refund.amount) !== cancellation.amountPaise)
            throw new Error('Gateway refund does not match cancellation.');
        await seatCancellation_1.SeatCancellation.updateOne({ _id: cancellation._id, status: 'pending' }, { $set: { razorpayRefundId: refund.id, lastError: null } });
        if (refund.status === 'processed' || refund.status === 'failed')
            await finalizeCancellation(cancellation._id, refund.id, refund.status === 'processed');
    }
    catch (error) {
        await seatCancellation_1.SeatCancellation.updateOne({ _id: cancellation._id, status: 'pending' }, { $set: { lastError: error instanceof Error ? error.message : 'Refund reconciliation failed.' } });
        console.error('Seat cancellation reconciliation:', cancellation._id, error);
    }
}
function startSeatCancellationWorker(intervalMs = 60000) {
    let running = false;
    const sweep = async () => {
        if (running)
            return;
        running = true;
        try {
            const pending = await seatCancellation_1.SeatCancellation.find({ status: 'pending' }).sort({ attemptedAt: 1 }).limit(20);
            for (const cancellation of pending)
                await processSeatCancellation(cancellation);
        }
        catch (error) {
            console.error('Seat cancellation sweep failed:', error);
        }
        finally {
            running = false;
        }
    };
    void sweep();
    const timer = setInterval(sweep, intervalMs);
    return () => clearInterval(timer);
}
//# sourceMappingURL=seatCancellationService.js.map