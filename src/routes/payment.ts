import crypto from 'crypto'
import express, { Request, Response } from 'express'
import mongoose, { isValidObjectId, Types } from 'mongoose'
import auth from '../middleware/auth'
import razorpay from '../config/razorpay'
import { PaymentModel } from '../models/payment'
import { Trip } from '../models/trip'
import { TripSeat } from '../models/tripSeat'
import { Booking } from '../models/booking'
import { tripRoom } from './socket'
import { AuthRequest } from '../types'

const router = express.Router()

export interface FulfillPaymentResult {
  success: boolean
  code?: string
  message: string
  booking?: InstanceType<typeof Booking> | null
  payment?: InstanceType<typeof PaymentModel> | null
  alreadyProcessed?: boolean
}

/** Shared captured-payment fulfillment for both verification and webhooks. */
export async function fulfillPayment({
  orderId,
  paymentId,
  passengerDetails,
}: {
  orderId: string
  paymentId: string
  passengerDetails?: { name: string; age: number; gender: string }[]
}): Promise<FulfillPaymentResult> {
  const gatewayPayment = await razorpay.payments.fetch(paymentId)
  if (gatewayPayment.id !== paymentId || gatewayPayment.order_id !== orderId) {
    return { success: false, code: 'PAYMENT_MISMATCH', message: 'Payment does not belong to this order.' }
  }
  const capturedAmount = Number(gatewayPayment.amount)
  const session = await mongoose.startSession()
  let result: FulfillPaymentResult
  try {
    result = await session.withTransaction(async (): Promise<FulfillPaymentResult> => {
      // Read fresh state on every transaction retry, including after a competing webhook commits.
      const payment = await PaymentModel.findOne({ razorpayOrderId: orderId }).session(session)
      if (!payment) {
        return { success: false, code: 'PAYMENT_NOT_FOUND', message: 'Payment record not found for this order.' }
      }
      if (payment.bookingId || ['completed', 'refund_pending', 'refund_failed', 'refunded', 'partially_refunded'].includes(payment.status)) {
        if (payment.razorpayPaymentId !== paymentId) {
          return { success: false, code: 'PAYMENT_MISMATCH', message: 'Another payment was already recorded for this order.' }
        }
        const booking = payment.bookingId ? await Booking.findById(payment.bookingId).session(session) : null
        return booking
          ? { success: true, message: 'Payment was already processed.', payment, booking, alreadyProcessed: true }
          : { success: false, code: payment.status.toUpperCase(), message: 'Booking could not be confirmed. Refund status: ' + payment.status, payment, alreadyProcessed: true }
      }
      if ((!gatewayPayment.captured && gatewayPayment.status !== 'refunded') || !['captured', 'refunded'].includes(gatewayPayment.status)) {
        return { success: false, code: 'PAYMENT_NOT_CAPTURED', message: 'Payment capture has not been confirmed.' }
      }
      if (!Number.isSafeInteger(capturedAmount) || capturedAmount <= 0) {
        return { success: false, code: 'PAYMENT_MISMATCH', message: 'Gateway returned an invalid payment amount.' }
      }

      const trip = await Trip.findById(payment.tripId).session(session)
      const seatFilter = {
        _id: { $in: payment.seatIds },
        tripId: payment.tripId,
        status: 'locked' as const,
        lockedBy: payment.userId,
        lockedUntil: { $gt: new Date() },
        ...(payment.lockId ? { lockId: payment.lockId } : {}),
      }
      const eligibleSeats = await TripSeat.countDocuments(seatFilter).session(session)
      const amountMatches = capturedAmount === payment.amountPaise && gatewayPayment.currency === payment.currency
      const hasRefund = gatewayPayment.status === 'refunded' || Number(gatewayPayment.amount_refunded ?? 0) > 0
      if (!amountMatches || hasRefund || !trip || !payment.seatIds.length || eligibleSeats !== payment.seatIds.length) {
        // Persist the captured payment and refund intent atomically. The worker performs the external refund.
        payment.status = 'refund_pending'
        payment.razorpayPaymentId = paymentId
        payment.capturedAmountPaise = capturedAmount
        payment.reconciliationReason = !amountMatches ? 'PAYMENT_AMOUNT_OR_CURRENCY_MISMATCH' : hasRefund ? 'PAYMENT_ALREADY_REFUNDED' : 'RESERVATION_UNAVAILABLE'
        await payment.save({ session })
        return { success: false, code: 'REFUND_PENDING', message: 'Booking could not be confirmed. Refund reconciliation has been scheduled.', payment }
      }

      // Acquire a write on the Payment before creating a booking, so concurrent transactions conflict here.
      payment.status = 'completed'
      payment.razorpayPaymentId = paymentId
      payment.capturedAmountPaise = capturedAmount
      await payment.save({ session })

      const bookingId = new Types.ObjectId()
      const bookedSeats = await TripSeat.updateMany(
        seatFilter,
        { $set: { status: 'booked', bookingId, lockedBy: null, lockedUntil: null, lockId: null } },
        { session }
      )
      if (bookedSeats.modifiedCount !== payment.seatIds.length) throw new Error('Reservation changed during fulfillment. Retry verification.')

      const [booking] = await Booking.create([{
        _id: bookingId,
        userId: payment.userId,
        busId: trip.busId,
        tripId: payment.tripId,
        seatIds: payment.seatIds,
        passengerDetails: payment.passengerDetails?.length ? payment.passengerDetails : passengerDetails || [],
        status: 'confirmed',
        razorpayOrderId: orderId,
        razorpayPaymentId: paymentId,
      }], { session })
      payment.bookingId = booking._id as Types.ObjectId
      await payment.save({ session })
      return { success: true, message: 'Payment verified and booking confirmed successfully.', booking, payment }
    })
  } finally {
    await session.endSession()
  }

  if (result.success && !result.alreadyProcessed && result.payment && global.io) {
    const payment = result.payment
    global.io.to(tripRoom(payment.tripId.toString())).emit('seatsUpdated', {
      tripId: payment.tripId.toString(),
      seatIds: payment.seatIds.map(id => id.toString()),
      status: 'booked',
    })
  }
  return result
}

// POST /create-order — create Razorpay order and pending Payment record
router.post('/create-order', auth, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?._id
    if (!userId || !isValidObjectId(userId)) {
      return res.status(401).json({ success: false, message: 'Unauthorized. Please login again.' })
    }

    const { tripId, seatIds, passengerDetails } = req.body as {
      tripId?: string
      seatIds?: string[]
      passengerDetails?: { name: string; age: number; gender: string }[]
    }

    if (!tripId || !isValidObjectId(tripId)) {
      return res.status(400).json({ success: false, message: 'A valid tripId is required.' })
    }

    if (!Array.isArray(seatIds) || seatIds.length === 0 || !seatIds.every((id) => isValidObjectId(id))) {
      return res.status(400).json({ success: false, message: 'seatIds must be a non-empty array of valid IDs.' })
    }

    // Verify trip exists (populate bus & route for Razorpay notes)
    const trip = await Trip.findById(tripId).populate({
      path: 'busId',
      select: 'operator busNumber routesId price',
      populate: { path: 'routesId', select: 'origin destination' },
    })
    if (!trip) {
      return res.status(404).json({ success: false, message: 'Trip not found.' })
    }
    if (trip.departureDate <= new Date()) return res.status(409).json({ success: false, message: 'This trip has already departed.' })
    const bus = trip.busId as unknown as {
      operator?: string
      busNumber?: string
      routesId?: { origin?: string; destination?: string }
      price: number
    } | null
    if (!bus) {
      return res.status(404).json({ success: false, message: 'Bus not found.' })
    }

    // Verify seats belong to this trip (populate physical seatNumber for Razorpay notes)
    const tripSeats = await TripSeat.find({
      _id: { $in: seatIds.map((id) => new Types.ObjectId(id)) },
      tripId: new Types.ObjectId(tripId),
    }).populate('seatId', 'seatNumber')

    if (tripSeats.length !== seatIds.length) {
      return res.status(400).json({ success: false, message: 'One or more seats do not belong to this trip.' })
    }

    const lockId = tripSeats[0]?.lockId
    if (!lockId || tripSeats.some(s => s.status !== 'locked' || String(s.lockedBy) !== String(userId) || !s.lockedUntil || s.lockedUntil <= new Date() || s.lockId !== lockId)) {
      return res.status(409).json({ success: false, message: 'Your seat reservation is no longer active.' })
    }

    const farePaise = Math.round(bus.price * 100)
    const amountPaise = farePaise * tripSeats.length
    if (typeof bus.price !== 'number' || !Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
      return res.status(409).json({ success: false, message: 'The bus fare is invalid. Please contact support.' })
    }
    const seatObjectIds = seatIds.map((id) => new Types.ObjectId(id))

    // 30 minutes order reuse window
    const ORDER_REUSE_TTL_MS = 30 * 60 * 1000
    const cutoffDate = new Date(Date.now() - ORDER_REUSE_TTL_MS)

    // 1. Mark older pending attempts for this user/trip as failed (garbage collection)
    await PaymentModel.updateMany(
      {
        userId: new Types.ObjectId(userId),
        tripId: new Types.ObjectId(tripId),
        status: 'pending',
        createdAt: { $lt: cutoffDate },
      },
      { $set: { status: 'failed' } }
    )

    // 2. Check if an active pending payment order already exists within 30 min
    const existingPayment = await PaymentModel.findOne({
      userId: new Types.ObjectId(userId),
      tripId: new Types.ObjectId(tripId),
      seatIds: { $all: seatObjectIds, $size: seatObjectIds.length },
      amountPaise,
      lockId,
      status: { $in: ['pending', 'failed'] },
      createdAt: { $gte: cutoffDate },
    }).sort({ createdAt: -1 })

    if (existingPayment) {
      try {
        const existingOrder = await razorpay.orders.fetch(existingPayment.razorpayOrderId)
        if (existingOrder.status === 'paid') {
          return res.status(409).json({ success: false, message: 'Payment already received for this reservation. Booking confirmation is pending.' })
        }
        if (existingOrder && Number(existingOrder.amount) === amountPaise && existingOrder.currency === 'INR' &&
          (existingOrder.status === 'created' || existingOrder.status === 'attempted')) {
          return res.status(200).json({
            success: true,
            id: existingOrder.id,
            amount: existingOrder.amount,
            currency: existingOrder.currency,
            key: process.env.razorpay_key_id,
            paymentId: existingPayment._id,
            order: existingOrder,
            reused: true,
          })
        }
      } catch (fetchErr) {
        console.warn('Could not determine existing Razorpay order status:', fetchErr)
        return res.status(503).json({ success: false, message: 'Could not verify the existing payment order. Please try again shortly.' })
      }
    }

    // 3. Otherwise create a new Razorpay Order (include bus & seat metadata in notes)
    const seatNumbers = tripSeats.map(
      (ts, idx) => (ts.seatId as unknown as { seatNumber?: string } | null)?.seatNumber || `Seat ${idx + 1}`
    )

    const options = {
      amount: amountPaise,
      currency: 'INR',
      receipt: `rcpt_${Date.now()}_${userId.toString().slice(-4)}`,
      notes: {
        tripId: trip._id.toString(),
        operator: bus?.operator || '',
        busNumber: bus?.busNumber || '',
        route: bus?.routesId ? `${bus.routesId.origin} to ${bus.routesId.destination}` : '',
        seats: seatNumbers.join(', '),
      },
    }

    const order = await razorpay.orders.create(options)

    // Save pending Payment in database with passengerDetails for webhook resilience
    const payment = new PaymentModel({
      userId: new Types.ObjectId(userId),
      tripId: new Types.ObjectId(tripId),
      seatIds: seatIds.map((id) => new Types.ObjectId(id)),
      lockId,
      amountPaise,
      currency: 'INR',
      razorpayOrderId: order.id,
      status: 'pending',
      passengerDetails: passengerDetails || [],
    })

    await payment.save()

    return res.status(201).json({
      success: true,
      id: order.id,
      amount: order.amount,
      currency: order.currency,
      key: process.env.razorpay_key_id,
      paymentId: payment._id,
      order,
    })
  } catch (error) {
    const err = error as Error
    console.error('Error creating payment order:', err.message)
    return res.status(500).json({ success: false, message: 'Failed to create payment order.', error: err.message })
  }
})

// POST /verify — verify Razorpay payment signature and complete booking (client-driven)
router.post('/verify', auth, async (req: AuthRequest, res: Response) => {
  const userId = req.user?._id
  if (!userId || !isValidObjectId(userId)) {
    return res.status(401).json({ success: false, message: 'Unauthorized. Please login again.' })
  }

  const {
    razorpayOrderId,
    razorpay_order_id,
    razorpayPaymentId,
    razorpay_payment_id,
    razorpaySignature,
    razorpay_signature,
    passengerDetails,
  } = req.body as {
    razorpayOrderId?: string
    razorpay_order_id?: string
    razorpayPaymentId?: string
    razorpay_payment_id?: string
    razorpaySignature?: string
    razorpay_signature?: string
    passengerDetails?: { name: string; age: number; gender: string }[]
  }

  const orderId = razorpayOrderId || razorpay_order_id
  const paymentId = razorpayPaymentId || razorpay_payment_id
  const signature = razorpaySignature || razorpay_signature

  if (!orderId || !paymentId || !signature) {
    return res.status(400).json({
      success: false,
      message: 'Missing required payment verification details (orderId, paymentId, signature).',
    })
  }

  try {
    const payment = await PaymentModel.findOne({ razorpayOrderId: orderId })
    if (!payment) {
      return res.status(404).json({ success: false, message: 'Payment record not found for this order.' })
    }

    if (payment.userId.toString() !== userId.toString()) {
      return res.status(403).json({ success: false, message: 'Access denied. You do not own this payment record.' })
    }

    // Verify Razorpay HMAC SHA256 signature
    const secret = process.env.razorpay_key_secret
    if (!secret) {
      console.error('Razorpay key secret is not configured in environment variables.')
      return res.status(500).json({ success: false, message: 'Payment gateway configuration error.' })
    }

    const expectedSignature = crypto
      .createHmac('sha256', secret)
      .update(`${orderId}|${paymentId}`)
      .digest('hex')

    if (expectedSignature !== signature) {
      return res.status(400).json({ success: false, message: 'Invalid payment signature. Verification failed.' })
    }

    // Fulfill booking via shared idempotent function
    const result = await fulfillPayment({ orderId, paymentId, passengerDetails })
    if (!result.success) {
      const status = result.code === 'PAYMENT_NOT_CAPTURED' || result.code === 'REFUND_PENDING' ? 202 : 409
      return res.status(status).json(result)
    }

    return res.status(200).json(result)
  } catch (error) {
    const err = error as Error
    console.error('Payment verification error:', err.message)
    return res.status(500).json({ success: false, message: 'Payment verification failed.', error: err.message })
  }
})

// POST /webhook — server-to-server webhook endpoint called directly by Razorpay
router.post('/webhook', async (req: Request, res: Response) => {
  const signature = req.headers['x-razorpay-signature'] as string
  if (!signature) {
    return res.status(400).json({ success: false, message: 'Missing Razorpay signature header.' })
  }

  const secret = process.env.razorpay_webhook_secret || process.env.razorpay_key_secret
  if (!secret) {
    console.error('[Webhook] Missing webhook secret in configuration.')
    return res.status(500).json({ success: false, message: 'Server webhook configuration error.' })
  }

  try {
    // Verify HMAC-SHA256 signature on the raw payload buffer
    const rawBody = (req as any).rawBody || JSON.stringify(req.body)
    const expectedSignature = crypto
      .createHmac('sha256', secret)
      .update(rawBody)
      .digest('hex')

    if (expectedSignature !== signature) {
      console.warn('[Webhook] Signature mismatch on incoming Razorpay webhook.')
      return res.status(400).json({ success: false, message: 'Invalid webhook signature.' })
    }

    const event = req.body?.event as string
    console.log(`[Webhook] Verified Razorpay event: ${event}`)

    if (event === 'order.paid' || event === 'payment.captured') {
      const orderEntity = req.body.payload?.order?.entity
      const paymentEntity = req.body.payload?.payment?.entity

      const orderId = orderEntity?.id || paymentEntity?.order_id
      let paymentId = paymentEntity?.id
      if (orderId && !paymentId) {
        const payments = await razorpay.orders.fetchPayments(orderId)
        paymentId = payments.items.find(payment => payment.status === 'captured' || payment.status === 'refunded')?.id
      }

      if (orderId && paymentId) {
        const result = await fulfillPayment({ orderId, paymentId })
        console.log(`[Webhook] Fulfill result for ${orderId}:`, result.message)
        if (!result.success && !['REFUND_PENDING', 'REFUND_FAILED', 'REFUNDED'].includes(result.code || '')) {
          return res.status(503).json({ success: false, message: result.message })
        }
      } else {
        return res.status(503).json({ success: false, message: 'Could not identify the captured payment yet.' })
      }
    } else if (event === 'payment.failed') {
      const paymentEntity = req.body.payload?.payment?.entity
      const orderId = paymentEntity?.order_id
      if (orderId) {
        await PaymentModel.updateOne(
          { razorpayOrderId: orderId, status: 'pending' },
          { $set: { status: 'failed' } }
        )
        console.log(`[Webhook] Marked payment as failed for order: ${orderId}`)
      }
    }

    // Razorpay requires a 200 OK response to acknowledge receipt
    return res.status(200).json({ status: 'ok' })
  } catch (error) {
    const err = error as Error
    console.error('[Webhook] Processing error:', err.message)
    // Return 200 to prevent Razorpay storming retries if it's an internal validation issue, or 500 if transient
    return res.status(500).json({ success: false, error: err.message })
  }
})

// GET /my-payments — get payment history for authenticated user
router.get('/my-payments', auth, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?._id
    if (!userId || !isValidObjectId(userId)) {
      return res.status(401).json({ success: false, message: 'Unauthorized.' })
    }

    const payments = await PaymentModel.find({ userId })
      .sort({ createdAt: -1 })
      .populate('tripId')
      .populate('bookingId')
      .lean()

    return res.json({ success: true, data: payments })
  } catch (error) {
    const err = error as Error
    return res.status(500).json({ success: false, message: 'Failed to fetch payments.', error: err.message })
  }
})

// GET /:id — get single payment details by Payment ID
router.get('/:id', auth, async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params
    if (!isValidObjectId(id)) {
      return res.status(400).json({ success: false, message: 'Invalid payment ID.' })
    }

    const payment = await PaymentModel.findById(id).populate('tripId').populate('bookingId')
    if (!payment) {
      return res.status(404).json({ success: false, message: 'Payment not found.' })
    }

    if (payment.userId.toString() !== req.user?._id.toString() && !req.user?.isAdmin) {
      return res.status(403).json({ success: false, message: 'Access denied.' })
    }

    return res.json({ success: true, data: payment })
  } catch (error) {
    const err = error as Error
    return res.status(500).json({ success: false, message: 'Failed to fetch payment.', error: err.message })
  }
})

export default router
