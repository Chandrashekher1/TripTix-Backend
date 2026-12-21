"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = __importDefault(require("express"));
const mongoose_1 = require("mongoose");
const auth_1 = __importDefault(require("../middleware/auth"));
const booking_1 = require("../models/booking");
const seatCancellation_1 = require("../models/seatCancellation");
const seatCancellationService_1 = require("../services/seatCancellationService");
const invoiceService_1 = require("../services/invoiceService");
const router = express_1.default.Router();
// GET /my-bookings — list authenticated user's bookings with bus, route, trip, and seat numbers
router.get('/my-bookings', auth_1.default, async (req, res) => {
    try {
        const userId = req.user?._id;
        if (!userId || !(0, mongoose_1.isValidObjectId)(userId)) {
            return res.status(401).json({ success: false, message: 'Unauthorized.' });
        }
        const bookings = await booking_1.Booking.find({ userId })
            .sort({ createdAt: -1 })
            .populate({
            path: 'busId',
            select: 'operator busNumber busType dep_time arrivalTime price routesId',
            populate: { path: 'routesId', select: 'origin destination distance' },
        })
            .populate('tripId', 'departureDate')
            .populate({
            path: 'seatIds',
            select: 'seatId',
            populate: { path: 'seatId', select: 'seatNumber seatPreference' },
        })
            .lean();
        return res.json({ success: true, data: bookings });
    }
    catch (err) {
        const error = err;
        console.error('Error fetching user bookings:', error.message);
        return res.status(500).json({ success: false, message: 'Server error' });
    }
});
// POST /:id/cancel-seats — durably request a partial/full refund.
router.post('/:id/cancel-seats', auth_1.default, async (req, res) => {
    try {
        const bookingId = req.params.id;
        const userId = req.user?._id;
        const { seatIds } = req.body ?? {};
        if (!userId || !(0, mongoose_1.isValidObjectId)(userId))
            return res.status(401).json({ success: false, message: 'Unauthorized.' });
        if (!(0, mongoose_1.isValidObjectId)(bookingId) || !Array.isArray(seatIds) || !seatIds.length ||
            !seatIds.every(id => typeof id === 'string' && (0, mongoose_1.isValidObjectId)(id))) {
            return res.status(400).json({ success: false, message: 'Valid booking and seat IDs are required.' });
        }
        const normalized = seatIds.map(id => String(new mongoose_1.Types.ObjectId(id)));
        if (new Set(normalized).size !== normalized.length)
            return res.status(400).json({ success: false, message: 'Duplicate seat IDs are not allowed.' });
        const cancellation = await (0, seatCancellationService_1.requestSeatCancellation)(String(new mongoose_1.Types.ObjectId(bookingId)), normalized, String(userId), Boolean(req.user?.isAdmin));
        if (cancellation.status === 'pending')
            await (0, seatCancellationService_1.processSeatCancellation)(cancellation);
        const current = await seatCancellation_1.SeatCancellation.findById(cancellation._id);
        if (!current)
            throw new Error('Cancellation record missing.');
        const booking = await booking_1.Booking.findById(current.bookingId);
        const cancelledIds = new Set(current.seats.map(seat => String(seat.seatId)));
        const completed = current.status === 'completed';
        return res.status(completed ? 200 : current.status === 'failed' ? 409 : 202).json({
            success: current.status !== 'failed', cancellationId: current._id, cancellationStatus: current.status,
            message: completed ? 'Seats cancelled and refund processed.' : current.status === 'failed' ? 'Refund failed. Seats remain booked.' : 'Cancellation is pending refund confirmation. Seats remain reserved.',
            refundAmountInr: completed ? current.amountPaise / 100 : 0,
            requestedRefundAmountInr: current.amountPaise / 100,
            razorpayRefundId: current.razorpayRefundId, bookingStatus: booking?.status,
            cancelledSeats: completed ? booking?.cancelledSeats.filter(seat => cancelledIds.has(String(seat.seatId))) : [],
        });
    }
    catch (error) {
        if (error instanceof seatCancellationService_1.CancellationError)
            return res.status(error.statusCode).json({ success: false, message: error.message });
        console.error('Seat cancellation error:', error);
        return res.status(500).json({ success: false, message: 'Could not process cancellation. Please retry.' });
    }
});
// GET /:id/cancellations — allow the owner to inspect pending and completed refunds.
router.get('/:id/cancellations', auth_1.default, async (req, res) => {
    try {
        if (!(0, mongoose_1.isValidObjectId)(req.params.id))
            return res.status(400).json({ success: false, message: 'Invalid booking ID.' });
        const booking = await booking_1.Booking.findById(req.params.id);
        if (!booking)
            return res.status(404).json({ success: false, message: 'Booking not found.' });
        if (String(booking.userId) !== String(req.user?._id) && !req.user?.isAdmin)
            return res.status(403).json({ success: false, message: 'Access denied.' });
        const cancellations = await seatCancellation_1.SeatCancellation.find({ bookingId: booking._id }).sort({ createdAt: -1 }).lean();
        return res.json({ success: true, data: cancellations });
    }
    catch (error) {
        console.error('Cancellation history error:', error);
        return res.status(500).json({ success: false, message: 'Could not retrieve cancellations.' });
    }
});
// GET /:id/invoice — download PDF invoice (or ?format=json for structured invoice data)
router.get('/:id/invoice', auth_1.default, async (req, res) => {
    try {
        const id = req.params.id;
        if (!(0, mongoose_1.isValidObjectId)(id)) {
            return res.status(400).json({ success: false, message: 'Invalid booking ID.' });
        }
        const userId = req.user?._id;
        if (!userId || !(0, mongoose_1.isValidObjectId)(userId)) {
            return res.status(401).json({ success: false, message: 'Unauthorized.' });
        }
        const invoiceData = await (0, invoiceService_1.getBookingInvoiceData)(id, userId, Boolean(req.user?.isAdmin));
        if (req.query.format === 'json') {
            return res.json({ success: true, data: invoiceData });
        }
        const pdfBuffer = await (0, invoiceService_1.generateInvoicePdfBuffer)(invoiceData);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="TripTix-${invoiceData.invoiceNumber}.pdf"`);
        res.setHeader('Content-Length', pdfBuffer.length);
        return res.send(pdfBuffer);
    }
    catch (err) {
        if (err instanceof invoiceService_1.InvoiceError) {
            return res.status(err.statusCode).json({ success: false, message: err.message });
        }
        const error = err;
        console.error('Error generating invoice:', error.message);
        return res.status(500).json({ success: false, message: 'Failed to generate invoice.' });
    }
});
// POST /book — create a booking
router.post('/book', auth_1.default, async (req, res) => {
    try {
        const { userId, busId, passengerDetails, seatIds } = req.body;
        if (!userId || !busId || !passengerDetails?.length || !seatIds?.length) {
            return res.status(400).json({ success: false, message: 'Missing fields' });
        }
        const booking = new booking_1.Booking({ userId, busId, passengerDetails, seatIds });
        await booking.save();
        return res.status(201).json({ success: true, message: 'Booking confirmed', booking });
    }
    catch (err) {
        const error = err;
        console.error(error.message);
        return res.status(500).json({ success: false, message: 'Server error' });
    }
});
exports.default = router;
//# sourceMappingURL=booking.js.map