import express, { Request, Response } from 'express'
import { GoogleGenerativeAI } from '@google/generative-ai'

const router = express.Router()

router.post('/', async (req: Request, res: Response) => {
  const message = typeof req.body?.message === 'string' ? req.body.message.trim() : ''
  if (!message || message.length > 2000) {
    return res.status(400).json({ success: false, message: 'Please send a message under 2,000 characters.' })
  }

  const apiKey = process.env.GEMINI_API_KEY
  if (!apiKey) {
    return res.status(503).json({ success: false, message: 'The assistant is temporarily unavailable.' })
  }

  try {
    const genAI = new GoogleGenerativeAI(apiKey)
    const model = genAI.getGenerativeModel({ model: process.env.GEMINI_MODEL || 'gemini-2.5-flash' })
    const result = await model.generateContent(
      `You are TripTix's concise customer support assistant. Help with bus search, seat selection, booking, payment, tracking, and cancellations. Do not claim to access a user's account or booking. Direct account-specific requests to the user's Profile page.\n\nCustomer message: ${message}`
    )
    return res.json({ success: true, reply: result.response.text() })
  } catch (error) {
    console.error('Chat assistant request failed:', (error as Error).message)
    return res.status(502).json({ success: false, message: 'The assistant could not respond. Please try again.' })
  }
})

export default router
