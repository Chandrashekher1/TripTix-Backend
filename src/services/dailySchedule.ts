import { Types } from 'mongoose'
import BusModel from '../models/buses'
import { Trip } from '../models/trip'
import { TripSeat } from '../models/tripSeat'
import { Seat } from '../models/seat'

const DAY = 86400000
const IST = 330 * 60000
export const SCHEDULE_DAYS = 30

export function travelDate(date: Date): string {
  return new Date(date.getTime() + IST).toISOString().slice(0, 10)
}

export function startOfTravelDate(date: string): Date {
  const start = new Date(date + 'T00:00:00+05:30')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(start.getTime()) || travelDate(start) !== date) {
    throw new RangeError('Invalid travel date. Use YYYY-MM-DD.')
  }
  return start
}

function clockTime(value: string) {
  const time = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i.exec(value.trim())
  if (time) {
    const hours = Number(time[1])
    const minutes = Number(time[2])
    const seconds = Number(time[3] || 0)
    if (minutes > 59 || seconds > 59 || (time[4] ? hours < 1 || hours > 12 : hours > 23)) return NaN
    const hour = time[4] ? hours % 12 + (time[4].toUpperCase() === 'PM' ? 12 : 0) : hours
    return ((hour * 60 + minutes) * 60 + seconds) * 1000
  }
  const timestamp = Date.parse(value)
  return (timestamp + IST) % DAY
}

export function dailyDeparture(template: string, start: Date): Date {
  return new Date(start.getTime() + clockTime(template))
}

export function arrivalForTrip(departure: Date, depTime: string, arrivalTime: string): Date | null {
  const difference = Date.parse(arrivalTime) - Date.parse(depTime)
  const duration = difference > 0 && difference < 7 * DAY
    ? difference : (clockTime(arrivalTime) - clockTime(depTime) + DAY) % DAY
  return Number.isFinite(duration) ? new Date(departure.getTime() + duration) : null
}

type ScheduleBus = { _id: Types.ObjectId; dep_time: string; arrivalTime: string }

// Exact departure and (trip, physical seat) unique indexes make repeated schedules safe.
export async function ensureDailyTrips(buses: ScheduleBus[], start: Date, days: number, now = new Date()) {
  if (!buses.length) return
  const busIds = buses.map(bus => bus._id)
  const end = new Date(start.getTime() + days * DAY)
  const filter = { busId: { $in: busIds }, departureDate: { $gte: start, $lt: end } }
  const existing = await Trip.find(filter).select('busId departureDate').lean()
  const layouts = await Seat.find({ busId: { $in: busIds } }).select('_id busId').lean()
  const seatsByBus = new Map<string, Types.ObjectId[]>()
  for (const seat of layouts) {
    const key = String(seat.busId)
    const layout = seatsByBus.get(key) ?? []
    layout.push(seat._id)
    seatsByBus.set(key, layout)
  }
  const scheduled = new Set(existing.map(trip => String(trip.busId) + travelDate(trip.departureDate)))
  const missing = []
  for (const bus of buses) {
    if (!seatsByBus.has(String(bus._id))) continue
    for (let offset = 0; offset < days; offset++) {
      const departureDate = dailyDeparture(bus.dep_time, new Date(start.getTime() + offset * DAY))
      if (!Number.isFinite(departureDate.getTime()) || departureDate <= now || scheduled.has(String(bus._id) + travelDate(departureDate))) continue
      missing.push({ updateOne: { filter: { busId: bus._id, departureDate },
        update: { $setOnInsert: { busId: bus._id, departureDate } }, upsert: true } })
    }
  }
  if (missing.length) await Trip.bulkWrite(missing, { ordered: false })
  const trips = (missing.length ? await Trip.find(filter).select('busId departureDate').lean() : existing)
    .filter(trip => trip.departureDate > now)
  if (!trips.length) return
  const inventory = await TripSeat.find({ tripId: { $in: trips.map(trip => trip._id) } }).select('tripId seatId').lean()
  const present = new Set(inventory.map(seat => String(seat.tripId) + String(seat.seatId)))
  for (const trip of trips) {
    const seats = seatsByBus.get(String(trip.busId)) ?? []
    const missingSeats = seats.filter(id => !present.has(String(trip._id) + String(id)))
    if (!missingSeats.length) continue
    await TripSeat.bulkWrite(missingSeats.map(seatId => ({
      updateOne: {
        filter: { tripId: trip._id, seatId },
        update: { $setOnInsert: { status: 'available' as const, lockedBy: null, lockedUntil: null, lockId: null } },
        upsert: true,
        timestamps: false,
      },
    })), { ordered: false })
  }
}

export async function listDepartures<T extends ScheduleBus>(buses: T[], date?: string, now = new Date()) {
  const start = startOfTravelDate(date ?? travelDate(now))
  const end = new Date(start.getTime() + (date ? 1 : 2) * DAY)
  if (end <= now || !buses.length) return []
  await ensureDailyTrips(buses, start, date ? 1 : 2, now)
  const trips = await Trip.find({ busId: { $in: buses.map(bus => bus._id) },
    departureDate: { $gt: now, $gte: start, $lt: end } }).sort({ departureDate: 1 }).lean()
  const counts = await TripSeat.aggregate<{ _id: Types.ObjectId; availableSeats: number }>([
    { $match: { tripId: { $in: trips.map(trip => trip._id) },
      $or: [{ status: 'available' }, { status: 'locked', lockedUntil: { $lte: now } }] } },
    { $group: { _id: '$tripId', availableSeats: { $sum: 1 } } },
  ])
  const available = new Map(counts.map(item => [String(item._id), item.availableSeats]))
  const byBus = new Map<string, typeof trips[number]>()
  for (const trip of trips) {
    const key = String(trip.busId)
    if (!byBus.has(key) && available.has(String(trip._id))) byBus.set(key, trip)
  }
  return buses.flatMap(bus => {
    const trip = byBus.get(String(bus._id))
    if (!trip) return []
    const departure = trip.departureDate
    return [{ ...bus, date: departure, travelDate: travelDate(departure), departureDate: departure, dep_time: departure,
      arrivalTime: arrivalForTrip(departure, bus.dep_time, bus.arrivalTime), tripId: trip._id, availableSeats: available.get(String(trip._id))! }]
  })
}

export function startDailySchedule() {
  let running = false
  const refresh = async () => {
    if (running) return
    running = true
    try {
      const buses = await BusModel.find().select('dep_time arrivalTime').lean()
      const start = startOfTravelDate(travelDate(new Date()))
      for (const bus of buses) await ensureDailyTrips([bus], start, SCHEDULE_DAYS)
    } catch (error) {
      console.error('Daily departure inventory refresh failed:', error)
    } finally {
      running = false
    }
  }
  void refresh()
  const timer = setInterval(refresh, 60 * 60 * 1000)
  return () => clearInterval(timer)
}
