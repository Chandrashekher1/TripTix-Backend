import express, { Request, Response } from 'express'
import bcrypt from 'bcrypt'
import { Users } from '../models/users'
import { validateAuth, LoginInput } from '../validations/auth'

const router = express.Router()

// POST / — login (generic error prevents user enumeration)
router.post('/', async (req: Request, res: Response) => {
  try {
    const { error } = validateAuth(req.body as LoginInput)
    if (error) return res.status(400).send(error.details[0].message)

    const user = await Users.findOne({ email: req.body.email })
    const validPassword = user ? await bcrypt.compare(req.body.password as string, user.password) : false

    // Generic message prevents user enumeration
    if (!user || !validPassword) {
      return res.status(400).json({ success: false, message: 'Invalid email or password.' })
    }

    const token = user.generateAuthToken()
    return res.header('Authorization', token).json({
      success: true,
      token,
      _id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      isAdmin: user.isAdmin,
    })
  } catch (err) {
    const error = err as Error
    console.error('Login error', error.message)
    return res.status(500).json({ success: false, message: 'Internal server error' })
  }
})

export default router
