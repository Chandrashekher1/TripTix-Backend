"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
require("dotenv/config");
const dailySchedule_1 = require("./services/dailySchedule");
const http_1 = __importDefault(require("http"));
const cors_1 = __importDefault(require("cors"));
const express_1 = __importDefault(require("express"));
const socket_io_1 = require("socket.io");
const db_1 = __importDefault(require("./config/db"));
const routes_1 = __importDefault(require("./startup/routes"));
const socket_1 = __importDefault(require("./routes/socket"));
const lockExpiryWorker_1 = require("./services/lockExpiryWorker");
const paymentReconciliationWorker_1 = require("./services/paymentReconciliationWorker");
const seatCancellationService_1 = require("./services/seatCancellationService");
const app = (0, express_1.default)();
const server = http_1.default.createServer(app);
const io = new socket_io_1.Server(server, {
    cors: {
        origin: '*',
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
        allowedHeaders: ['Content-Type', 'Authorization'],
        exposedHeaders: ['Authorization'],
        credentials: true,
    },
});
global.io = io;
(0, socket_1.default)(io);
app.use((0, cors_1.default)({
    origin: '*',
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    exposedHeaders: ['Authorization'],
    credentials: true,
}));
(0, routes_1.default)(app);
(0, db_1.default)().then(() => {
    (0, lockExpiryWorker_1.startLockExpiryWorker)(io);
    (0, paymentReconciliationWorker_1.startPaymentReconciliationWorker)();
    (0, seatCancellationService_1.startSeatCancellationWorker)();
    (0, dailySchedule_1.startDailySchedule)();
});
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
    console.log(`Listening on port ${PORT}...`);
});
//# sourceMappingURL=index.js.map