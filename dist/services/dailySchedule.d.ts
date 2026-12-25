import { Types } from 'mongoose';
export declare const SCHEDULE_DAYS = 30;
export declare function travelDate(date: Date): string;
export declare function startOfTravelDate(date: string): Date;
export declare function dailyDeparture(template: string, start: Date): Date;
export declare function arrivalForTrip(departure: Date, depTime: string, arrivalTime: string): Date | null;
type ScheduleBus = {
    _id: Types.ObjectId;
    dep_time: string;
    arrivalTime: string;
};
export declare function ensureDailyTrips(buses: ScheduleBus[], start: Date, days: number, now?: Date): Promise<void>;
export declare function listDepartures<T extends ScheduleBus>(buses: T[], date?: string, now?: Date): Promise<(T & {
    date: Date;
    travelDate: string;
    departureDate: Date;
    dep_time: Date;
    arrivalTime: Date | null;
    tripId: Types.ObjectId;
    availableSeats: number;
})[]>;
export declare function startDailySchedule(): () => void;
export {};
//# sourceMappingURL=dailySchedule.d.ts.map