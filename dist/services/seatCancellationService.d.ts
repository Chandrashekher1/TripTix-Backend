import mongoose, { Types } from 'mongoose';
import { ISeatCancellation } from '../models/seatCancellation';
export declare class CancellationError extends Error {
    statusCode: number;
    constructor(statusCode: number, message: string);
}
export declare function requestSeatCancellation(bookingId: string, seatIds: string[], userId: string, isAdmin: boolean): Promise<mongoose.Document<unknown, {}, ISeatCancellation, {}, {}> & ISeatCancellation & Required<{
    _id: Types.ObjectId;
}> & {
    __v: number;
}>;
export declare function processSeatCancellation(cancellation: ISeatCancellation): Promise<void>;
export declare function startSeatCancellationWorker(intervalMs?: number): () => void;
//# sourceMappingURL=seatCancellationService.d.ts.map