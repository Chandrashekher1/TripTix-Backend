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
exports.Booking = void 0;
const mongoose_1 = __importStar(require("mongoose"));
const BookingSchema = new mongoose_1.Schema({
    userId: { type: mongoose_1.Schema.Types.ObjectId, required: true, ref: 'users' },
    busId: { type: mongoose_1.Schema.Types.ObjectId, required: true, ref: 'Buses' },
    tripId: { type: mongoose_1.Schema.Types.ObjectId, required: true, ref: 'Trip' },
    seatIds: [{ type: mongoose_1.Schema.Types.ObjectId, required: true, ref: 'TripSeat' }],
    passengerDetails: [
        {
            name: { type: String, required: true, lowercase: true, trim: true },
            age: { type: Number, required: true, min: 1, max: 120 },
            gender: { type: String, required: true, lowercase: true, trim: true },
            seatId: { type: mongoose_1.Schema.Types.ObjectId, ref: 'TripSeat' },
        },
    ],
    cancelledSeats: [
        {
            seatId: { type: mongoose_1.Schema.Types.ObjectId, required: true, ref: 'TripSeat' },
            seatNumber: { type: String, required: true },
            passengerName: { type: String, required: true },
            refundAmountPaise: { type: Number, required: true },
            razorpayRefundId: { type: String, required: true },
            cancelledAt: { type: Date, default: Date.now },
        },
    ],
    pendingCancellationId: { type: mongoose_1.Schema.Types.ObjectId, ref: 'SeatCancellation' },
    status: {
        type: String,
        required: true,
        enum: ['confirmed', 'partially_cancelled', 'cancelled'],
        default: 'confirmed',
    },
    razorpayOrderId: { type: String, unique: true, sparse: true },
    razorpayPaymentId: { type: String, unique: true, sparse: true },
    createdAt: { type: Date, default: Date.now },
});
exports.Booking = mongoose_1.default.model('Booking', BookingSchema);
//# sourceMappingURL=booking.js.map