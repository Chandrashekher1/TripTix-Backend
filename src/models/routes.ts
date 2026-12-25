import mongoose, { Document, Schema, Model } from 'mongoose'
import { escapeRegex } from '../middleware/security'

export interface IRoute extends Document {
  origin: string
  destination: string
  distance: number
}

const RoutesSchema = new Schema<IRoute>({
  origin: { type: String, required: true, lowercase: true, trim: true },
  destination: { type: String, required: true, lowercase: true, trim: true },
  distance: { type: Number, required: true },
})

export const Routes: Model<IRoute> = mongoose.model<IRoute>('Routes', RoutesSchema)

// Older station records can contain padding. Match both endpoints exactly after trimming.
export function stationPairFilter(origin: string, destination: string) {
  const station = (name: string) => new RegExp('^\\s*' + escapeRegex(name.trim()) + '\\s*$', 'i')
  return { origin: station(origin), destination: station(destination) }
}

