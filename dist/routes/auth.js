"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = __importDefault(require("express"));
const bcrypt_1 = __importDefault(require("bcrypt"));
const users_1 = require("../models/users");
const auth_1 = require("../validations/auth");
const router = express_1.default.Router();
// POST / — login (generic error prevents user enumeration)
router.post('/', async (req, res) => {
    try {
        const { error } = (0, auth_1.validateAuth)(req.body);
        if (error)
            return res.status(400).send(error.details[0].message);
        const user = await users_1.Users.findOne({ email: req.body.email });
        const validPassword = user ? await bcrypt_1.default.compare(req.body.password, user.password) : false;
        // Generic message prevents user enumeration
        if (!user || !validPassword) {
            return res.status(400).json({ success: false, message: 'Invalid email or password.' });
        }
        const token = user.generateAuthToken();
        return res.header('Authorization', token).json({
            success: true,
            token,
            _id: user.id,
            name: user.name,
            email: user.email,
            phone: user.phone,
            isAdmin: user.isAdmin,
        });
    }
    catch (err) {
        const error = err;
        console.error('Login error', error.message);
        return res.status(500).json({ success: false, message: 'Internal server error' });
    }
});
exports.default = router;
//# sourceMappingURL=auth.js.map