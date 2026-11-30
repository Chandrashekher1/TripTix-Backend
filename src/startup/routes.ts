import { Application } from 'express'
import express from 'express'
import payment from '../routes/payment'
import bus from '../routes/buses'
import booking from '../routes/booking'
import seat from '../routes/seat'
import route from '../routes/route'
import trip from '../routes/trip'
import user from '../routes/users'
import auth from '../routes/auth'
import chat from '../routes/chat'

export default function (app: Application): void {
  app.use(
    express.json({
      verify: (req: any, _res, buf) => {
        req.rawBody = buf
      },
    })
  )
  app.use(express.urlencoded({ extended: true }))
  app.use('/api/v1/user', user)
  app.use('/api/v1/login', auth)
  app.use('/api/v1/route', route)
  app.use('/api/v1/seat', seat)
  app.use('/api/v1/trip', trip)
  app.use('/api/v1/booking', booking)
  app.use('/api/v1/bus', bus)
  app.use('/api/v1/payment', payment)
  app.use('/api/v1/chat', chat)
}

