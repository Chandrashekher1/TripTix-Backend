import { Document, Model } from 'mongoose';
export interface IRoute extends Document {
    origin: string;
    destination: string;
    distance: number;
}
export declare const Routes: Model<IRoute>;
export declare function stationPairFilter(origin: string, destination: string): {
    origin: RegExp;
    destination: RegExp;
};
//# sourceMappingURL=routes.d.ts.map