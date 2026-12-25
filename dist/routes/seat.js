"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = __importDefault(require("express"));
const mongoose_1 = require("mongoose");
const auth_1 = __importDefault(require("../middleware/auth"));
const admin_1 = __importDefault(require("../middleware/admin"));
const seat_1 = require("../models/seat");
const tripSeat_1 = require("../models/tripSeat");
const trip_1 = require("../models/trip");
const seatLockService_1 = require("../services/seatLockService");
const socket_1 = require("./socket");
const router = express_1.default.Router();
router.get('/reservations', auth_1.default, async (req, res) => {
    try {
        const seats = await tripSeat_1.TripSeat.find({ lockedBy: req.user._id, status: 'locked', lockedUntil: { $gt: new Date() } })
            .select('_id tripId lockId lockedUntil').lean();
        const trips = await trip_1.Trip.find({ _id: { $in: seats.map(seat => seat.tripId) } }).select('busId').lean();
        const buses = new Map(trips.map(trip => [trip._id.toString(), trip.busId.toString()]));
        const reservations = new Map();
        for (const seat of seats) {
            const tripId = seat.tripId.toString();
            const busId = buses.get(tripId);
            if (!seat.lockId || !seat.lockedUntil || !busId)
                continue;
            const key = `${tripId}:${seat.lockId}`;
            const reservation = reservations.get(key) ?? { tripId, busId, lockId: seat.lockId, lockedUntil: seat.lockedUntil, selectedSeats: [] };
            reservation.selectedSeats.push(seat._id.toString());
            reservations.set(key, reservation);
        }
        return res.json({ success: true, data: [...reservations.values()] });
    }
    catch (err) {
        return res.status(500).json({ success: false, message: 'Could not retrieve reservations.' });
    }
});
router.post('/reservations/release', auth_1.default, async (req, res) => {
    try {
        const { tripId, seatIds, lockId } = req.body ?? {};
        if (typeof lockId !== 'string' || !lockId)
            return res.status(400).json({ success: false, message: 'A lock ID is required.' });
        const released = await (0, seatLockService_1.unlockSeats)(tripId, seatIds, String(req.user._id), lockId);
        if (released.length)
            global.io?.to((0, socket_1.tripRoom)(tripId)).emit('seatsUpdated', { tripId, seatIds: released, status: 'available' });
        return res.json({ success: true, seatIds: released });
    }
    catch (err) {
        if (err instanceof seatLockService_1.SeatLockError)
            return res.status(400).json({ success: false, message: err.message });
        return res.status(500).json({ success: false, message: 'Could not release reservation.' });
    }
});
router.get('/trip/:tripId', async (req, res) => {
    try {
        const tripId = req.params.tripId;
        if (!(0, mongoose_1.isValidObjectId)(tripId)) {
            return res.status(400).json({ error: 'Invalid trip ID' });
        }
        if (!await trip_1.Trip.exists({ _id: tripId, departureDate: { $gt: new Date() } })) {
            return res.status(404).json({ message: 'This departure is no longer available.' });
        }
        const tripSeats = await tripSeat_1.TripSeat.find({ tripId })
            .select('_id status seatId lockedUntil')
            .populate('seatId', 'seatNumber seatPreference')
            .lean();
        if (tripSeats.length === 0) {
            return res.status(404).json({ message: 'No seats found for this trip.' });
        }
        const now = Date.now();
        const data = tripSeats.map((ts) => {
            const seat = ts.seatId;
            const expired = ts.status === 'locked' && ts.lockedUntil && ts.lockedUntil.getTime() <= now;
            return {
                _id: ts._id,
                seatNumber: seat?.seatNumber,
                seatPreference: seat?.seatPreference,
                status: expired ? 'available' : ts.status,
            };
        });
        return res.json({ success: true, data });
    }
    catch (err) {
        const error = err;
        return res.status(500).json({ message: 'Internal Server error', error: error.message });
    }
});
// GET /:id — get all seats for a bus
router.get('/:id', async (req, res) => {
    try {
        const busId = req.params.id;
        if (!(0, mongoose_1.isValidObjectId)(busId)) {
            return res.status(400).json({ error: 'Invalid bus ID' });
        }
        const seats = await seat_1.Seat.find({ busId }).select('_id seatNumber status seatPreference busId');
        if (!seats || seats.length === 0) {
            return res.status(404).json({ message: 'No seats found for this bus.' });
        }
        return res.json({ success: true, data: seats });
    }
    catch (err) {
        const error = err;
        return res.status(500).json({ message: 'Internal Server error', error: error.message });
    }
});
// POST /add — create a seat (admin)
router.post('/add', [auth_1.default, admin_1.default], async (req, res) => {
    try {
        const { seatNumber, seatPreference, busId } = req.body;
        if (!seatNumber || !seatPreference || !busId) {
            return res.status(400).json({ message: 'Missing required fields.' });
        }
        if (!(0, mongoose_1.isValidObjectId)(busId)) {
            return res.status(400).json({ message: 'Invalid bus ID.' });
        }
        const seat = await seat_1.Seat.create({ seatNumber, seatPreference, busId });
        return res.status(201).json({ message: 'Seat created successfully', seat });
    }
    catch (err) {
        const error = err;
        if (error.code === 11000) {
            return res.status(409).json({ message: 'A seat with this number already exists for this bus.' });
        }
        return res.status(500).json({ error: error.message });
    }
});
router.patch('/:id', [auth_1.default, admin_1.default], async (req, res) => {
    try {
        if (!(0, mongoose_1.isValidObjectId)(req.params.id)) {
            return res.status(400).json({ message: 'Invalid seat ID.' });
        }
        const { seatNumber, seatPreference } = req.body;
        const update = {};
        if (seatNumber !== undefined)
            update.seatNumber = seatNumber;
        if (seatPreference !== undefined)
            update.seatPreference = seatPreference;
        if (Object.keys(update).length === 0) {
            return res.status(400).json({ message: 'seatNumber or seatPreference is required.' });
        }
        const seat = await seat_1.Seat.findByIdAndUpdate(req.params.id, update, { new: true, runValidators: true });
        if (!seat)
            return res.status(404).json({ message: 'Seat not found.' });
        return res.json({ success: true, data: seat });
    }
    catch (err) {
        const error = err;
        if (error.code === 11000) {
            return res.status(409).json({ message: 'A seat with this number already exists for this bus.' });
        }
        return res.status(500).json({ error: error.message });
    }
});
router.delete('/:id', [auth_1.default, admin_1.default], async (req, res) => {
    try {
        if (!(0, mongoose_1.isValidObjectId)(req.params.id)) {
            return res.status(400).json({ message: 'Invalid seat ID.' });
        }
        const seat = await seat_1.Seat.findByIdAndDelete(req.params.id);
        if (!seat)
            return res.status(404).json({ message: 'Seat not found.' });
        return res.json({ success: true, message: 'Seat deleted successfully.' });
    }
    catch (err) {
        const error = err;
        return res.status(500).json({ error: error.message });
    }
});
exports.default = router;
//# sourceMappingURL=seat.js.map